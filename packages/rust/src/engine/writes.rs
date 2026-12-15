mod batch;
mod batch_groups;
mod replay;
mod replicated;

use std::sync::Arc;

use super::durable::log::PendingLog;
use super::index::IndexState;
use super::memory::{MemoryGuard, reserve_for_document};
use super::vectors::HeldWrite;
use crate::config::validate_doc_id;
use crate::error::{ErrorCode, NarsilError, Result};
use crate::index::indexed::IndexedDocument;
use crate::index::partition::Partition;
use crate::index::segment::SegmentEntry;
use crate::schema::{
    require_document_within_size_limit, validate_document, validate_document_strict,
    validate_required_fields,
};
use crate::value::{Map, Value};

pub(crate) use batch::{
    ChunkWrite, InsertChunk, UpdateChunk, insert_chunk, insert_chunks, remove_batch, update_chunk,
    update_chunks,
};
pub(crate) use replay::{place_document, replay_delete, replay_index};
pub(crate) use replicated::{
    apply_primary_insert, apply_primary_remove, apply_primary_update, check_primary_document,
    check_replicated_document,
};

pub(crate) type NextDocumentId<'a> = dyn Fn() -> Result<String> + 'a;

#[derive(Debug, Clone, PartialEq)]
pub struct BatchFailure {
    pub doc_id: String,
    pub error: NarsilError,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct BatchResult {
    pub succeeded: Vec<String>,
    pub failed: Vec<BatchFailure>,
}

pub(crate) fn provided_doc_id(document: &Map) -> Option<&str> {
    match document.get("id") {
        Some(Value::String(id)) if !id.is_empty() => Some(id),
        _ => None,
    }
}

pub(crate) fn require_matching_doc_id(doc_id: &str, document: &Map) -> Result<()> {
    match provided_doc_id(document) {
        Some(embedded) if embedded != doc_id => Err(NarsilError::new(
            ErrorCode::DOC_VALIDATION_FAILED,
            format!(
                "The call names document id \"{doc_id}\" while the document's own id field is \"{embedded}\", so the stored document would contradict the key that it is stored under"
            ),
        )
        .with_details([
            ("docId", Value::from(doc_id)),
            ("documentId", Value::from(embedded)),
        ])),
        _ => Ok(()),
    }
}

pub(crate) fn insert_doc_id(
    doc_id: Option<&str>,
    document: &Map,
    next_id: &NextDocumentId<'_>,
) -> Result<String> {
    if let Some(doc_id) = doc_id {
        require_matching_doc_id(doc_id, document)?;
    }
    let id = match doc_id.or_else(|| provided_doc_id(document)) {
        Some(id) => id.to_string(),
        None => next_id()?,
    };
    validate_doc_id(&id)?;
    Ok(id)
}

fn require_required_fields(index: &IndexState, document: &Map) -> Result<()> {
    match &index.config().required {
        Some(required) if !required.is_empty() => validate_required_fields(document, required),
        _ => Ok(()),
    }
}

fn assert_capacity(index: &IndexState, partitions: &[Arc<Partition>], pending: u64) -> Result<()> {
    let Some(per_partition) = index
        .config()
        .partitions
        .as_ref()
        .and_then(|partitions| partitions.max_docs_per_partition)
    else {
        return Ok(());
    };
    let count = index.changes.capacity_partitions(partitions.len()) as u64;
    let total_capacity = per_partition.saturating_mul(count);
    let current: u64 = partitions
        .iter()
        .map(|partition| partition.snapshot().document_count())
        .sum::<u64>()
        + pending;
    if current < total_capacity {
        return Ok(());
    }
    Err(NarsilError::new(
        ErrorCode::PARTITION_CAPACITY_EXCEEDED,
        format!(
            "Index \"{}\" has reached its capacity of {total_capacity} documents ({per_partition} per partition × {count} partitions)",
            index.name
        ),
    )
    .with_details([
        ("indexName", Value::from(index.name.as_str())),
        ("currentCount", Value::from(current)),
        ("totalCapacity", Value::from(total_capacity)),
        ("maxDocsPerPartition", Value::from(per_partition)),
        ("partitionCount", Value::from(count)),
    ]))
}

fn validated(index: &IndexState, document: &Map) -> Result<()> {
    validate_document(document, &index.schema, index.pattern_value_limit())?;
    if index.config().strict == Some(true) {
        validate_document_strict(document, &index.schema)?;
    }
    Ok(())
}

fn already_exists(id: &str, partition: usize) -> NarsilError {
    NarsilError::new(
        ErrorCode::DOC_ALREADY_EXISTS,
        format!("Document \"{id}\" already exists in partition {partition}"),
    )
    .with_details([
        ("docId", Value::from(id)),
        ("partitionId", Value::from(partition)),
    ])
}

fn apply_insert(
    index: &IndexState,
    partitions: &[Arc<Partition>],
    id: &str,
    mut document: Map,
    log: &mut PendingLog<'_>,
) -> Result<()> {
    let routed = index.route(id, partitions.len());
    let Some(partition) = partitions.get(routed) else {
        return Err(index.not_found(id));
    };
    if partition.snapshot().has(id)? {
        return Err(already_exists(id, routed));
    }
    index.vectors.require_dimensions(&document)?;
    validated(index, &document)?;
    let encoded = log.encode(&document)?;
    let vectors = index.vectors.take_vectors(&mut document, false);
    let indexed = index.index_document(&document)?;
    let stored = Arc::new(document);
    index.changes.track_write(id)?;
    index.vectors.insert_vectors(id, &vectors)?;
    let freeze = |entry: &SegmentEntry| index.freeze_entry(entry);
    let appended = index.publish(|| {
        partition.write(|snapshot| snapshot.append(id.to_string(), stored, indexed, &freeze))
    });
    match appended {
        Ok(()) => {
            let previous = log.inserted_previous();
            log.record_index(routed as u32, id, encoded, previous);
        }
        Err(_) => {
            let _ = index.vectors.remove_vectors(id);
        }
    }
    appended
}

fn held_document(held: Option<&Map>) -> Result<&Map> {
    held.ok_or_else(|| {
        NarsilError::new(
            ErrorCode::DOC_VALIDATION_FAILED,
            "The write received no document",
        )
    })
}

pub(crate) fn insert(
    index: &IndexState,
    memory: &MemoryGuard,
    held: &mut HeldWrite,
    doc_id: Option<&str>,
    next_id: &NextDocumentId<'_>,
) -> Result<String> {
    let document = held_document(held.document())?;
    let id = insert_doc_id(doc_id, document, next_id)?;
    require_required_fields(index, document)?;
    index.vectors.embed_held_write(&index.name, held)?;
    require_document_within_size_limit(held_document(held.prepared())?)?;
    let appended = {
        let _writer = index.lock_writes()?;
        memory.refuse_while_full(&index.name)?;
        let _reserved = reserve_for_document(memory, index, held_document(held.prepared())?, None)?;
        let document = held.take().ok_or_else(|| index.not_found(&id))?;
        let mut log = PendingLog::begin(index.log())?;
        let partitions = index.partitions();
        assert_capacity(index, &partitions, 0)?;
        apply_insert(index, &partitions, &id, document, &mut log)?;
        log.append()
    };
    appended.wait_for_one()?;
    Ok(id)
}

fn apply_update(
    index: &IndexState,
    partitions: &[Arc<Partition>],
    id: &str,
    mut document: Map,
    log: &mut PendingLog<'_>,
) -> Result<()> {
    index.vectors.require_dimensions(&document)?;
    let Some(at) = index.locate(partitions, id)? else {
        return Err(index.not_found(id));
    };
    validated(index, &document)?;
    let encoded = log.encode(&document)?;
    let previous = log.previous_of(index, id)?;
    let vectors = index.vectors.take_vectors(&mut document, true);
    let indexed = index.index_document(&document)?;
    index.changes.track_write(id)?;
    let undo = index.vectors.update_vectors(id, &vectors)?;
    let routed = index.route(id, partitions.len());
    let replaced = index.publish(|| {
        replace_document(
            index,
            partitions,
            at,
            routed,
            id,
            Arc::new(document),
            indexed,
        )
    });
    match replaced {
        Ok(()) => log.record_index(
            index.route(id, partitions.len()) as u32,
            id,
            encoded,
            previous,
        ),
        Err(_) => index.vectors.undo(id, undo),
    }
    replaced
}

fn replace_document(
    index: &IndexState,
    partitions: &[Arc<Partition>],
    at: usize,
    target: usize,
    id: &str,
    stored: Arc<Map>,
    indexed: IndexedDocument,
) -> Result<()> {
    let analyse = |document: &Map| index.index_document(document);
    let freeze = |entry: &SegmentEntry| index.freeze_entry(entry);
    if target != at {
        partitions[at].write(|snapshot| snapshot.remove(id, &analyse))?;
        let target = partitions.get(target).unwrap_or(&partitions[at]);
        return target.write(|snapshot| snapshot.append(id.to_string(), stored, indexed, &freeze));
    }
    partitions[at].write(|snapshot| {
        snapshot.remove(id, &analyse)?;
        snapshot.append(id.to_string(), stored, indexed, &freeze)
    })
}

fn prepare_update(index: &IndexState, doc_id: &str, held: &mut HeldWrite) -> Result<()> {
    validate_doc_id(doc_id)?;
    let document = held_document(held.document())?;
    require_matching_doc_id(doc_id, document)?;
    require_required_fields(index, document)?;
    index.vectors.embed_held_write(&index.name, held)?;
    require_document_within_size_limit(held_document(held.prepared())?)
}

pub(crate) fn update(
    index: &IndexState,
    memory: &MemoryGuard,
    doc_id: &str,
    held: &mut HeldWrite,
) -> Result<()> {
    prepare_update(index, doc_id, held)?;
    let appended = {
        let _writer = index.lock_writes()?;
        memory.refuse_while_full(&index.name)?;
        let prepared = held_document(held.prepared())?;
        let _reserved = reserve_for_document(memory, index, prepared, Some(doc_id))?;
        let document = held.take().ok_or_else(|| index.not_found(doc_id))?;
        let mut log = PendingLog::begin(index.log())?;
        let partitions = index.partitions();
        apply_update(index, &partitions, doc_id, document, &mut log)?;
        log.append()
    };
    appended.wait_for_one()
}

pub(crate) fn apply_remove(
    index: &IndexState,
    partitions: &[Arc<Partition>],
    id: &str,
    log: &mut PendingLog<'_>,
) -> Result<()> {
    let Some(at) = index.locate(partitions, id)? else {
        return Err(index.not_found(id));
    };
    let analyse = |document: &Map| index.index_document(document);
    let previous = log.previous_of(index, id)?;
    index.changes.track_write(id)?;
    let undo = index.vectors.remove_document_vectors(id)?;
    let removed =
        index.publish(
            || match partitions[at].write(|snapshot| snapshot.remove(id, &analyse))? {
                Some(_) => Ok(()),
                None => Err(index.not_found(id)),
            },
        );
    match removed {
        Ok(()) => log.record_delete(index.route(id, partitions.len()) as u32, id, previous),
        Err(_) => index.vectors.undo(id, undo),
    }
    removed
}

pub(crate) fn remove(index: &IndexState, doc_id: &str) -> Result<()> {
    validate_doc_id(doc_id)?;
    let appended = {
        let _writer = index.lock_writes()?;
        let mut log = PendingLog::begin(index.log())?;
        let partitions = index.partitions();
        apply_remove(index, &partitions, doc_id, &mut log)?;
        log.append()
    };
    appended.wait_for_one()
}
