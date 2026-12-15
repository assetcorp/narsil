use super::super::{
    payload::{string_field, string_list},
    search::{global_stats, wire_facets},
    wire_params::{WireParams, wire_params},
    wire_values::{flag, number, object, text, whole},
};
use super::{MultiContext, invalid};
use crate::constants::{
    FETCH_GROUP_DOCUMENT_IDS, MAX_DOC_ID_LENGTH, MAX_FIELD_NAME_LENGTH, MAX_FIELDS_LIST,
    MAX_MULTI_CANDIDATES, MAX_SAFE_INTEGER, MAX_TERM_LENGTH,
};
use crate::error::{ClusterError, ClusterResult, codes};
use narsil::partitions::{MultiAnchor, MultiPartition, MultiRow, PartitionQuery};
use narsil::{Map, ScoringMode, SearchMode, Value};
use std::collections::BTreeMap;

pub(super) fn query(body: &Map, size: Option<usize>) -> ClusterResult<(Map, WireParams)> {
    let wire = wire_params(body.get("params"), size)?;
    let q = &wire.params;
    if q.pinned.is_some()
        || q.search_after.is_some()
        || q.offset != Some(0)
        || q.vector.as_ref().is_some_and(|v| v.text.is_some())
    {
        return Err(invalid());
    }
    Ok((
        object(body.get("params"), "params")?
            .ok_or_else(invalid)?
            .clone(),
        wire,
    ))
}

pub(super) fn counts(values: BTreeMap<String, u64>) -> Value {
    Value::Object(
        values
            .into_iter()
            .map(|(field, n)| (field, Value::from(n)))
            .collect(),
    )
}

fn numbers(values: &[(String, f64)]) -> Value {
    Value::Object(
        values
            .iter()
            .map(|(field, n)| (field.clone(), Value::from(*n)))
            .collect(),
    )
}

fn fetch(state: &MultiPartition, body: &Map) -> ClusterResult<Map> {
    let ids = string_list(
        body.get("ids"),
        "ids",
        FETCH_GROUP_DOCUMENT_IDS,
        MAX_DOC_ID_LENGTH,
        codes::CONFIG_INVALID,
    )?;
    let vectors = flag(body.get("vectors"), "vectors")?.ok_or_else(invalid)?;
    let components =
        flag(body.get("includeScoreComponents"), "includeScoreComponents")?.ok_or_else(invalid)?;
    let fields = body
        .get("fields")
        .map(|v| {
            string_list(
                Some(v),
                "fields",
                MAX_FIELDS_LIST,
                MAX_FIELD_NAME_LENGTH,
                codes::CONFIG_INVALID,
            )
        })
        .transpose()?;
    let mut documents = Vec::new();
    for id in ids {
        let Some(document) = state.fetch(&id, fields.clone(), vectors)? else {
            continue;
        };
        let mut row = Map::new();
        if components && let Some(c) = state.components(&id) {
            let scores = [
                ("termFrequencies", numbers(&c.term_frequencies)),
                ("fieldLengths", numbers(&c.field_lengths)),
                ("idf", numbers(&c.idf)),
            ]
            .into_iter()
            .collect();
            row.insert("scoreComponents", Value::Object(scores));
        }
        row.insert("docId", Value::String(id));
        row.insert("document", Value::Object(document));
        row.insert("highlights", Value::Null);
        documents.push(Value::Object(row));
    }
    Ok([("documents", Value::Array(documents))]
        .into_iter()
        .collect())
}

fn id(row: &Map) -> ClusterResult<String> {
    string_field(
        row.get("docId"),
        "docId",
        MAX_DOC_ID_LENGTH,
        codes::CONFIG_INVALID,
    )
}

fn ranks(state: &MultiPartition, body: &Map) -> ClusterResult<Map> {
    let vector = match text(body.get("mode"), "mode")? {
        Some("vector") => true,
        Some("fulltext") => false,
        _ => return Err(invalid()),
    };
    let Some(Value::Array(entries)) = body.get("entries") else {
        return Err(invalid());
    };
    if entries.len() > MAX_MULTI_CANDIDATES {
        return Err(ClusterError::new(
            "SEARCH_WORK_CAP_EXCEEDED",
            "Too many rank entries",
        ));
    }
    let mut preceding = Vec::with_capacity(entries.len());
    for entry in entries {
        let row = object(Some(entry), "entry")?.ok_or_else(invalid)?;
        let score = number(row.get("score"), "score")?.ok_or_else(invalid)?;
        preceding.push(Value::from(state.preceding(vector, &id(row)?, score)?));
    }
    Ok([("preceding", Value::Array(preceding))]
        .into_iter()
        .collect())
}

fn anchor(after: &Map) -> ClusterResult<MultiAnchor> {
    let include_equal = flag(after.get("includeEqual"), "includeEqual")?.ok_or_else(invalid)?;
    let score = number(after.get("score"), "score")?;
    let sort_values = match (after.get("sortValues"), score) {
        (Some(Value::Array(values)), None) => Some(values.clone()),
        (None, Some(_)) => None,
        _ => return Err(invalid()),
    };
    Ok(MultiAnchor {
        include_equal,
        row: MultiRow {
            id: id(after)?,
            score: score.unwrap_or_default(),
            sort_values,
        },
    })
}

fn check_leg(open: &Map, leg: &Map, vector: bool) -> ClusterResult<()> {
    let hybrid = text(open.get("mode"), "mode")? == Some("hybrid")
        || text(open.get("term"), "term")?.is_some_and(|s| !s.trim().is_empty());
    let clear = |key: &str| {
        key == "hybrid"
            || if vector {
                key == "term" || hybrid && matches!(key, "group" | "facets")
            } else {
                key == "vector"
            }
    };
    for (key, _) in open.iter().chain(leg.iter()) {
        if key == "mode" {
            continue;
        }
        let expected = if clear(key) {
            &Value::Null
        } else {
            open.get(key).unwrap_or(&Value::Null)
        };
        if leg.get(key).unwrap_or(&Value::Null) != expected {
            return Err(invalid());
        }
    }
    Ok(())
}

fn search(
    context: &MultiContext,
    state: &mut MultiPartition,
    body: &Map,
    work: u64,
) -> ClusterResult<(Map, u64)> {
    let size = whole(
        body.get("facetShardSize"),
        "facetShardSize",
        u32::MAX as f64,
    )?;
    let (leg, wire) = query(body, size.map(|n| n as usize))?;
    let mut params = wire.params;
    let vector = match params.mode {
        Some(SearchMode::Vector) if params.vector.is_some() => true,
        Some(SearchMode::Fulltext) => false,
        _ => return Err(invalid()),
    };
    check_leg(&context.params, &leg, vector)?;
    if size == Some(0) || size.is_some() && params.facets.is_none() {
        return Err(invalid());
    }
    let after = object(body.get("after"), "after")?
        .map(anchor)
        .transpose()?;
    if after.as_ref().is_some_and(|a| {
        vector
            || a.row.sort_values.as_ref().map(Vec::len) != params.sort.as_ref().map(Vec::len)
            || a.row.sort_values.iter().flatten().any(|v| match v {
                Value::Number(n) => !n.is_finite(),
                Value::Null | Value::String(_) | Value::Bool(_) => false,
                _ => true,
            })
    }) {
        return Err(invalid());
    }
    if let Some(group) = params.group.as_mut() {
        group.limit = group
            .limit
            .map(crate::query::routing::oversampled_shard_size);
    }
    let global = global_stats(body.get("globalStats"))?;
    if let Some(stats) = &global {
        if vector || params.scoring != Some(ScoringMode::Dfs) {
            return Err(invalid());
        }
        let total = stats.total_documents;
        if total.fract() != 0.0
            || total > MAX_SAFE_INTEGER as f64
            || stats
                .doc_frequencies
                .values()
                .any(|n| *n > total || n.fract() != 0.0)
        {
            return Err(invalid());
        }
        let raw = object(body.get("globalStats"), "globalStats")?.ok_or_else(invalid)?;
        let lengths =
            object(raw.get("totalFieldLengths"), "totalFieldLengths")?.ok_or_else(invalid)?;
        for (field, length) in lengths.iter() {
            let n = whole(Some(length), field, MAX_SAFE_INTEGER as f64)?.ok_or_else(invalid)?;
            if stats.average_field_lengths.get(field) != Some(&(n as f64 / total.max(1.0))) {
                return Err(invalid());
            }
        }
    } else if !vector && params.scoring == Some(ScoringMode::Dfs) {
        return Err(invalid());
    }
    let partition = context.binding.partition;
    let confinement = PartitionQuery {
        index_uuid: Some(context.binding.uuid.clone()),
        partition_ids: vec![partition],
        global_stats: global,
        rescore_window: wire.rescore_window,
        index_bm25: wire.index_bm25,
    };
    let ranking = state.search(params, &confinement, after, work)?;
    let scored_entry = |row: MultiRow| {
        Value::Object(
            [
                ("docId", Value::String(row.id)),
                ("score", Value::from(row.score)),
                (
                    "sortValues",
                    row.sort_values.map_or(Value::Null, Value::Array),
                ),
            ]
            .into_iter()
            .collect(),
        )
    };
    let scored = ranking.rows.into_iter().map(scored_entry).collect();
    let groups = ranking.groups.map_or(Value::Null, |groups| {
        Value::Array(
            groups
                .into_iter()
                .map(|group| {
                    let rows = group.rows.into_iter().map(scored_entry).collect();
                    Value::Object(
                        [
                            ("values", Value::Object(group.values)),
                            ("scored", Value::Array(rows)),
                        ]
                        .into_iter()
                        .collect(),
                    )
                })
                .collect(),
        )
    });
    let result = [
        ("partitionId", Value::from(partition)),
        ("scored", Value::Array(scored)),
        ("totalHits", Value::from(ranking.count)),
    ]
    .into_iter()
    .collect();
    let (facets, bounds) = wire_facets(ranking.facets.as_ref());
    let payload = [
        ("results", Value::Array(vec![Value::Object(result)])),
        ("countExact", Value::Bool(ranking.exact)),
        ("facets", facets),
        ("facetErrorBounds", bounds),
        ("groups", groups),
    ]
    .into_iter()
    .collect();
    Ok((payload, ranking.work_used))
}

pub(super) fn execute(
    context: &MultiContext,
    state: &mut MultiPartition,
    operation: &str,
    body: Map,
    work: u64,
) -> ClusterResult<(Map, u64)> {
    let output = match operation {
        "search" => return search(context, state, &body, work),
        "fetch" => fetch(state, &body)?,
        "ranks" => ranks(state, &body)?,
        "stats" => {
            let tokens = string_list(
                body.get("tokens"),
                "tokens",
                MAX_MULTI_CANDIDATES,
                MAX_TERM_LENGTH,
                codes::CONFIG_INVALID,
            )?;
            [("docFrequencies", counts(state.frequencies(&tokens)?))]
                .into_iter()
                .collect()
        }
        _ => return Err(invalid()),
    };
    Ok((output, 0))
}
