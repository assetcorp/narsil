use super::batch_groups::{InsertItem, insert_in_groups, update_in_groups};
use super::{
    BatchFailure, BatchResult, NextDocumentId, apply_remove, prepare_update, provided_doc_id,
    require_required_fields,
};
use crate::config::validate_doc_id;
use crate::engine::constants::BATCH_CHUNK_DOCUMENTS;
use crate::engine::durable::log::{AppendedLog, LogFailure, PendingLog};
use crate::engine::index::IndexState;
use crate::engine::memory::{MemoryGuard, refused_after};
use crate::engine::vectors::{HeldChunk, HeldWrite};
use crate::error::{NarsilError, Result};
use crate::index::partition::in_keyword_batch;
use crate::value::Map;

fn settle_logged(result: &mut BatchResult, failures: Vec<LogFailure>) {
    for failure in failures {
        for doc_id in &failure.doc_ids {
            if let Some(at) = result.succeeded.iter().position(|held| held == doc_id) {
                result.succeeded.remove(at);
            }
        }
        refuse_each(result, failure.doc_ids, &failure.error);
    }
}

fn refuse_each(
    result: &mut BatchResult,
    doc_ids: impl IntoIterator<Item = String>,
    error: &NarsilError,
) {
    for doc_id in doc_ids {
        let error = error.clone();
        result.failed.push(BatchFailure { doc_id, error });
    }
}

fn refused_without_id(document: &Map, resolved: Option<&str>, error: NarsilError) -> BatchFailure {
    let doc_id = resolved
        .or_else(|| provided_doc_id(document))
        .unwrap_or_default()
        .to_string();
    BatchFailure { doc_id, error }
}

pub(crate) enum ChunkWrite {
    Written,
    Refused {
        error: NarsilError,
        failed: Vec<BatchFailure>,
    },
    Stopped {
        refused_doc_id: String,
    },
}

pub(crate) struct InsertChunk {
    held: HeldChunk,
    ids: Vec<Option<String>>,
    refused: Vec<bool>,
    refusals: Vec<BatchFailure>,
}

impl InsertChunk {
    pub(crate) fn refuse(self, error: &NarsilError, result: &mut BatchResult) {
        result.failed.extend(self.refusals);
        let documents = self.held.documents().iter().zip(&self.refused);
        for ((document, refused), id) in documents.zip(&self.ids) {
            if !*refused {
                result
                    .failed
                    .push(refused_without_id(document, id.as_deref(), error.clone()));
            }
        }
    }

    pub(crate) fn refuse_after(
        self,
        index_name: &str,
        refused_doc_id: &str,
        result: &mut BatchResult,
    ) {
        result.failed.extend(self.refusals);
        let documents = self.held.documents().iter().zip(&self.refused);
        for ((document, refused), id) in documents.zip(&self.ids) {
            if !*refused {
                let doc_id = id
                    .as_deref()
                    .or_else(|| provided_doc_id(document))
                    .unwrap_or_default();
                let error = refused_after(index_name, doc_id, refused_doc_id);
                result.failed.push(BatchFailure {
                    doc_id: doc_id.to_string(),
                    error,
                });
            }
        }
    }
}

pub(crate) fn insert_chunks(
    documents: Vec<Map>,
    resolved_ids: Vec<Option<String>>,
) -> Vec<InsertChunk> {
    let mut chunks = Vec::new();
    let mut pending = documents.into_iter();
    let mut pending_ids = resolved_ids.into_iter();
    loop {
        let documents: Vec<Map> = pending.by_ref().take(BATCH_CHUNK_DOCUMENTS).collect();
        if documents.is_empty() {
            return chunks;
        }
        let ids = documents
            .iter()
            .map(|_| pending_ids.next().flatten())
            .collect();
        chunks.push(InsertChunk {
            refused: vec![false; documents.len()],
            held: HeldChunk::new(documents),
            ids,
            refusals: Vec::new(),
        });
    }
}

pub(crate) fn insert_chunk(
    index: &IndexState,
    memory: &MemoryGuard,
    chunk: &mut InsertChunk,
    result: &mut BatchResult,
    next_id: &NextDocumentId<'_>,
) -> Result<ChunkWrite> {
    let documents = chunk.held.documents();
    let checked = documents.iter().zip(chunk.refused.iter_mut());
    for ((document, refused), id) in checked.zip(&chunk.ids) {
        if *refused {
            continue;
        }
        if let Err(error) = require_required_fields(index, document) {
            *refused = true;
            let refusal = refused_without_id(document, id.as_deref(), error);
            chunk.refusals.push(refusal);
        }
    }
    let mut failed = chunk.refusals.clone();
    let mut refused = chunk.refused.clone();
    let refusals = index
        .vectors
        .embed_held_chunk(&index.name, &mut chunk.held, &mut refused);
    let documents = chunk.held.documents();
    for (at, error) in refusals.lasting {
        let (Some(document), Some(slot)) = (documents.get(at), chunk.refused.get_mut(at)) else {
            continue;
        };
        *slot = true;
        let id = chunk.ids.get(at).and_then(Option::as_deref);
        let refusal = refused_without_id(document, id, error);
        chunk.refusals.push(refusal.clone());
        failed.push(refusal);
    }
    for (at, error) in refusals.embedded {
        if let Some(document) = documents.get(at) {
            let id = chunk.ids.get(at).and_then(Option::as_deref);
            failed.push(refused_without_id(document, id, error));
        }
    }
    let appended = {
        let _writer = match index.lock_writes().and_then(|writer| {
            memory.refuse_while_full(&index.name)?;
            Ok(writer)
        }) {
            Ok(writer) => writer,
            Err(error) => {
                for ((document, refused), id) in documents.iter().zip(&refused).zip(&chunk.ids) {
                    if !*refused {
                        failed.push(refused_without_id(document, id.as_deref(), error.clone()));
                    }
                }
                return Ok(ChunkWrite::Refused { error, failed });
            }
        };
        result.failed.append(&mut failed);
        let documents = chunk.held.take();
        let ids = std::mem::take(&mut chunk.ids);
        let items = documents
            .into_iter()
            .zip(&refused)
            .zip(ids)
            .filter(|((_, refused), _)| !**refused)
            .map(|((document, _), resolved)| InsertItem { document, resolved })
            .collect();
        let mut log = PendingLog::begin(index.log())?;
        let stopped = insert_in_groups(index, memory, items, &mut log, result, next_id);
        (log.append(), stopped)
    };
    settle(result, appended)
}

fn settle(
    result: &mut BatchResult,
    (appended, stopped): (AppendedLog<'_>, Option<String>),
) -> Result<ChunkWrite> {
    settle_logged(result, appended.wait());
    Ok(match stopped {
        Some(refused_doc_id) => ChunkWrite::Stopped { refused_doc_id },
        None => ChunkWrite::Written,
    })
}

pub(crate) struct UpdateChunk {
    updates: Vec<(String, HeldWrite)>,
}

impl UpdateChunk {
    pub(crate) fn refuse(self, error: &NarsilError, result: &mut BatchResult) {
        refuse_each(
            result,
            self.updates.into_iter().map(|(doc_id, _)| doc_id),
            error,
        );
    }

    pub(crate) fn refuse_after(
        self,
        index_name: &str,
        refused_doc_id: &str,
        result: &mut BatchResult,
    ) {
        for (doc_id, _) in self.updates {
            let error = refused_after(index_name, &doc_id, refused_doc_id);
            result.failed.push(BatchFailure { doc_id, error });
        }
    }
}

pub(crate) fn update_chunks(updates: Vec<(String, Map)>) -> Vec<UpdateChunk> {
    let mut chunks = Vec::new();
    let mut pending = updates.into_iter();
    loop {
        let updates: Vec<(String, HeldWrite)> = pending
            .by_ref()
            .take(BATCH_CHUNK_DOCUMENTS)
            .map(|(doc_id, document)| (doc_id, HeldWrite::new(document)))
            .collect();
        if updates.is_empty() {
            return chunks;
        }
        chunks.push(UpdateChunk { updates });
    }
}

pub(crate) fn update_chunk(
    index: &IndexState,
    memory: &MemoryGuard,
    chunk: &mut UpdateChunk,
    result: &mut BatchResult,
) -> Result<ChunkWrite> {
    let mut failed = Vec::new();
    let mut prepared = vec![false; chunk.updates.len()];
    for ((doc_id, held), prepared) in chunk.updates.iter_mut().zip(prepared.iter_mut()) {
        match prepare_update(index, doc_id, held) {
            Ok(()) => *prepared = true,
            Err(error) => failed.push(BatchFailure {
                doc_id: doc_id.clone(),
                error,
            }),
        }
    }
    let appended = {
        let _writer = match index.lock_writes().and_then(|writer| {
            memory.refuse_while_full(&index.name)?;
            Ok(writer)
        }) {
            Ok(writer) => writer,
            Err(error) => {
                for ((doc_id, _), prepared) in chunk.updates.iter().zip(&prepared) {
                    if *prepared {
                        failed.push(BatchFailure {
                            doc_id: doc_id.clone(),
                            error: error.clone(),
                        });
                    }
                }
                return Ok(ChunkWrite::Refused { error, failed });
            }
        };
        result.failed.append(&mut failed);
        let mut log = PendingLog::begin(index.log())?;
        let stopped = update_in_groups(
            index,
            memory,
            &mut chunk.updates,
            &prepared,
            &mut log,
            result,
        );
        (log.append(), stopped)
    };
    settle(result, appended)
}

pub(crate) fn remove_batch(index: &IndexState, doc_ids: Vec<String>) -> Result<BatchResult> {
    let mut result = BatchResult::default();
    let (appended, batched) = {
        let _writer = match index.lock_writes() {
            Ok(writer) => writer,
            Err(error) => {
                refuse_each(&mut result, doc_ids, &error);
                return Ok(result);
            }
        };
        let mut log = PendingLog::begin(index.log())?;
        let partitions = index.partitions();
        let batched = in_keyword_batch(&partitions, || {
            for doc_id in doc_ids {
                let outcome = validate_doc_id(&doc_id)
                    .and_then(|()| apply_remove(index, &partitions, &doc_id, &mut log));
                match outcome {
                    Ok(()) => result.succeeded.push(doc_id),
                    Err(error) => result.failed.push(BatchFailure { doc_id, error }),
                }
            }
            Ok(())
        });
        (log.append(), batched)
    };
    settle_logged(&mut result, appended.wait());
    batched?;
    Ok(result)
}
