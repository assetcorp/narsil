mod operations;
pub(in crate::data) mod workers;

use super::{
    QueryDeps,
    payload::{answer, index_name, request_fields, string_field},
    wire_values::{flag, object, text, whole},
};
use crate::constants::{
    MAX_INDEX_UUID_LENGTH, MAX_SAFE_INTEGER, MAX_SEARCH_CONTEXT_ID_LENGTH,
    SEARCH_CONTEXT_ENTRY_BYTES,
};
use crate::data::search_contexts::keep_alive_of;
use crate::error::{ClusterError, ClusterResult, codes};
use crate::memory::{answer_refusal_of, estimate_document_bytes};
use crate::message::{TransportMessage, message_types};
use crate::query::selection::collect_active_candidates;
use narsil::partitions::MultiPartition;
use narsil::{Map, Value};
use std::collections::{BTreeMap, HashSet};

#[derive(Clone, PartialEq, Eq)]
pub(in crate::data) struct Binding {
    index: String,
    uuid: String,
    partition: u32,
}

pub(in crate::data) struct MultiContext {
    pub(in crate::data) binding: Binding,
    params: Map,
    generation: u64,
    state: workers::Snapshot,
}

pub(in crate::data) fn missing() -> ClusterError {
    ClusterError::new(
        codes::SEARCH_CONTEXT_MISSING,
        "The merged search context is unavailable",
    )
}

fn invalid() -> ClusterError {
    ClusterError::new(codes::CONFIG_INVALID, "Invalid merged partition request")
}

fn unavailable() -> ClusterError {
    ClusterError::new(
        codes::QUERY_NO_ACTIVE_REPLICA,
        "This copy cannot serve the merged search",
    )
}

fn check_room(deps: &QueryDeps<'_>, bytes: u64) -> ClusterResult<()> {
    if let Some(memory) = &deps.memory
        && let Some(error) = answer_refusal_of(memory, bytes, deps.copies.reserved_memory_bytes())
    {
        return Err(error);
    }
    Ok(())
}

async fn open(
    deps: &QueryDeps<'_>,
    owner: &str,
    binding: Binding,
    body: Map,
) -> ClusterResult<(String, Map, u64)> {
    let keep = whole(body.get("keepAliveMs"), "keepAliveMs", u32::MAX as f64)?
        .filter(|ms| *ms > 0)
        .ok_or_else(invalid)?;
    let collect = flag(body.get("collectStats"), "collectStats")?.ok_or_else(invalid)?;
    let mut paths = HashSet::new();
    let mut field_map = BTreeMap::new();
    for (field, path) in object(body.get("fieldMap"), "fieldMap")?
        .ok_or_else(invalid)?
        .iter()
    {
        let Value::String(path) = path else {
            return Err(invalid());
        };
        if field.is_empty() || path.is_empty() || !paths.insert(path) {
            return Err(invalid());
        }
        field_map.insert(field.clone(), path.clone());
    }
    let (params, wire) = operations::query(&body, None)?;
    let generation = wire.analysis_generation;
    let copies = deps.copies.clone();
    let index = binding.index.clone();
    check_room(
        deps,
        estimate_document_bytes(&body).saturating_add(SEARCH_CONTEXT_ENTRY_BYTES),
    )?;
    let (context, reply) = deps
        .analysis
        .answer_at(&index, generation, || async move {
            let held = binding.clone();
            let (state, reply) = deps
                .contexts
                .workers
                .capture(move || {
                    let state = MultiPartition::capture(
                        &copies.engine,
                        &binding.index,
                        binding.partition,
                        &wire.params,
                        field_map,
                    )?;
                    if copies.local_uuid(&binding.index)?.as_ref() != Some(&binding.uuid) {
                        return Err(unavailable());
                    }
                    let mut reply = Map::new();
                    reply.insert("analysisStale", Value::Bool(state.stale()));
                    if collect {
                        let stats = state.statistics(&wire.params)?;
                        let mut values = Map::new();
                        values.insert("totalDocuments", Value::from(stats.total_documents));
                        values.insert("docFrequencies", operations::counts(stats.doc_frequencies));
                        values.insert(
                            "totalFieldLengths",
                            operations::counts(stats.total_field_lengths),
                        );
                        reply.insert("stats", Value::Object(values));
                    }
                    Ok((state, reply))
                })
                .await?;
            Ok((
                MultiContext {
                    binding: held,
                    params,
                    generation,
                    state,
                },
                reply,
            ))
        })
        .await?;
    let id = deps
        .contexts
        .open_multi(owner, keep_alive_of(keep), context)?;
    Ok((id, reply, 0))
}

pub(super) async fn answer_multi(
    deps: &QueryDeps<'_>,
    message: &TransportMessage,
) -> ClusterResult<TransportMessage> {
    let mut fields = request_fields(message, "MultiRequest")?;
    let operation = text(fields.get("operation"), "operation")?
        .ok_or_else(invalid)?
        .to_owned();
    let binding = Binding {
        index: index_name(&fields, "MultiRequest")?,
        uuid: string_field(
            fields.get("indexUuid"),
            "indexUuid",
            MAX_INDEX_UUID_LENGTH,
            codes::CONFIG_INVALID,
        )?,
        partition: whole(fields.get("partitionId"), "partitionId", u32::MAX as f64)?
            .ok_or_else(invalid)? as u32,
    };
    let work = whole(
        fields.get("workLimit"),
        "workLimit",
        MAX_SAFE_INTEGER as f64,
    )?
    .ok_or_else(invalid)?;
    let Some(Value::Object(body)) = fields.remove("body") else {
        return Err(invalid());
    };
    let owner = &message.source_id;
    let close = operation == "close";
    if close && (work != 0 || !body.is_empty()) {
        return Err(invalid());
    }
    let mut id = String::new();
    let current = if operation == "open" {
        if fields.get("contextId").is_some() {
            return Err(invalid());
        }
        None
    } else {
        id = string_field(
            fields.get("contextId"),
            "contextId",
            MAX_SEARCH_CONTEXT_ID_LENGTH,
            codes::SEARCH_CONTEXT_MISSING,
        )?;
        deps.contexts.multi(&id, owner, &binding, close)?
    };
    let (id, output, used) = if close {
        (id, Map::new(), 0)
    } else {
        let table = deps
            .view
            .read_live(&binding.index)
            .await?
            .ok_or_else(unavailable)?;
        let assignment = table
            .assignments
            .get(f64::from(binding.partition))
            .ok_or_else(unavailable)?;
        if !collect_active_candidates(assignment)
            .iter()
            .any(|node| node == deps.node_id)
            || deps.copies.local_uuid(&binding.index)?.as_ref() != Some(&binding.uuid)
            || deps.copies.refuse_orphaned(&binding.index).is_err()
        {
            return Err(unavailable());
        }
        if let Some(context) = current {
            let action = operation.clone();
            let (output, used) = deps
                .analysis
                .answer_at(&binding.index, context.generation, || async move {
                    let held = context.clone();
                    context
                        .state
                        .use_state(move |state| {
                            operations::execute(&held, state, &action, body, work)
                        })
                        .await
                })
                .await?;
            deps.contexts.refresh(&id)?;
            (id, output, used)
        } else {
            open(deps, owner, binding.clone(), body).await?
        }
    };
    let reply = (|| {
        check_room(deps, estimate_document_bytes(&output))?;
        let payload = [
            ("operation", Value::from(operation.as_str())),
            ("indexName", Value::from(binding.index.as_str())),
            ("indexUuid", Value::from(binding.uuid.as_str())),
            ("partitionId", Value::from(binding.partition)),
            ("contextId", Value::from(id.as_str())),
            ("body", Value::Object(output)),
            ("workUsed", Value::from(used)),
        ]
        .into_iter()
        .collect();
        answer(
            message,
            message_types::QUERY_MULTI_RESULT,
            deps.node_id,
            payload,
        )
    })();
    if reply.is_err() && operation == "open" {
        let _ = deps.contexts.multi(&id, owner, &binding, true);
    }
    reply
}
