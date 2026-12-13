use super::{Budget, Target, malformed};
use crate::constants::{DEFAULT_FACET_SIZE, FETCH_GROUP_DOCUMENT_IDS, MAX_SAFE_INTEGER};
use crate::data::routed_partition;
use crate::error::{ClusterError, ClusterResult, codes};
use crate::query::{
    results::validate_fetch_result_payload, routing::oversampled_shard_size,
    search_answer::validate_search_result_payload,
};
use narsil::partitions::{MultiRow, RemoteDocuments, RemoteRanking};
use narsil::{FacetResult, Map, MergeOptions, ScoreComponents, SearchMode, SearchTarget, Value};
use std::collections::{BTreeMap, HashSet};
use std::sync::Arc;

pub(super) async fn search(
    target: &Target,
    index: usize,
    vector: bool,
    after: Option<Value>,
    budget: &mut Budget,
) -> ClusterResult<RemoteRanking> {
    let mut params = target.params.clone();
    params.mode = Some(if vector {
        SearchMode::Vector
    } else {
        SearchMode::Fulltext
    });
    params.hybrid = None;
    if vector {
        params.term = None;
        if target.hybrid {
            params.facets = None;
            params.group = None;
        }
    } else {
        params.vector = None;
    }
    let mut body = Map::new();
    body.insert("params", params.to_value());
    if let Some(after) = after {
        body.insert("after", after);
    }
    if params.facets.is_some() {
        body.insert(
            "facetShardSize",
            Value::from(oversampled_shard_size(
                params.facet_size.unwrap_or(DEFAULT_FACET_SIZE),
            )),
        );
    }
    if !vector && let Some(stats) = &target.global {
        body.insert("globalStats", stats.clone());
    }
    let mut ranking = RemoteRanking {
        target: index,
        vector,
        counts: Vec::new(),
        exact: true,
        parts: Vec::new(),
        group_hits: Vec::new(),
        ranks: Vec::new(),
        facets: Vec::new(),
    };
    for source in &target.sources {
        let answer = source.send("search", body.clone(), budget).await?;
        let Some(Value::Bool(exact)) = answer.get("countExact") else {
            return Err(malformed());
        };
        ranking.exact &= *exact;
        if answer.get("contextId").is_some() {
            return Err(malformed());
        }
        let mut result = validate_search_result_payload(answer).map_err(|_| malformed())?;
        let part = result.results.pop().ok_or_else(malformed)?;
        if !result.results.is_empty()
            || part.partition_id != source.address.partition
            || part.total_hits > MAX_SAFE_INTEGER
            || part.scored.len() > params.limit
        {
            return Err(malformed());
        }
        budget.charge(part.scored.len())?;
        let mut ids = HashSet::new();
        let mut rows = Vec::with_capacity(part.scored.len());
        for hit in part.scored {
            if !ids.insert(hit.doc_id.clone())
                || routed_partition(&hit.doc_id, target.sources.len()) != part.partition_id
                || params.sort.as_ref().map(Vec::len) != hit.sort_values.as_ref().map(Vec::len)
            {
                return Err(malformed());
            }
            rows.push(MultiRow {
                id: hit.doc_id,
                score: hit.score.ok_or_else(malformed)?,
                sort_values: hit.sort_values,
            });
        }
        ranking.parts.push(rows);
        ranking.counts.push(part.total_hits);
        super::groups::append(
            &mut ranking,
            result.groups,
            &params,
            part.partition_id,
            target.sources.len(),
            budget,
        )?;
        for (field, values) in result.facets.into_iter().flatten() {
            let error_bound = result
                .facet_error_bounds
                .as_ref()
                .and_then(|bounds| bounds.get(&field))
                .copied()
                .unwrap_or_default();
            if error_bound > MAX_SAFE_INTEGER || values.iter().any(|(_, n)| *n > MAX_SAFE_INTEGER) {
                return Err(malformed());
            }
            budget.charge(values.len())?;
            ranking.facets.push((
                field,
                FacetResult {
                    count: values.len(),
                    values,
                    error_bound,
                },
            ));
        }
    }
    Ok(ranking)
}

fn numbers(components: &Map, field: &str) -> ClusterResult<Vec<(String, f64)>> {
    let Some(Value::Object(map)) = components.get(field) else {
        return Err(malformed());
    };
    map.iter()
        .map(|(key, value)| match value {
            Value::Number(n) if n.is_finite() => Ok((key.clone(), *n)),
            _ => Err(malformed()),
        })
        .collect()
}

fn decode_scores(answer: &Map, remote: &mut RemoteDocuments) -> ClusterResult<()> {
    let Some(Value::Array(entries)) = answer.get("documents") else {
        return Err(malformed());
    };
    for entry in entries {
        let Value::Object(doc) = entry else {
            return Err(malformed());
        };
        let Some(Value::String(id)) = doc.get("docId") else {
            return Err(malformed());
        };
        if let Some(value) = doc.get("scoreComponents") {
            let Value::Object(scores) = value else {
                return Err(malformed());
            };
            remote.components.insert(
                id.clone(),
                ScoreComponents {
                    term_frequencies: numbers(scores, "termFrequencies")?,
                    field_lengths: numbers(scores, "fieldLengths")?,
                    idf: numbers(scores, "idf")?,
                },
            );
        }
    }
    Ok(())
}

pub(super) async fn prefetch(
    target: &Target,
    item: &SearchTarget,
    merge: &MergeOptions,
    rankings: &[RemoteRanking],
    remote: &mut RemoteDocuments,
    budget: &mut Budget,
) -> ClusterResult<()> {
    let mut batches = vec![BTreeMap::new(); target.sources.len()];
    let mut partial = vec![BTreeMap::new(); target.sources.len()];
    let mut keyword = HashSet::new();
    for ranking in rankings {
        for (batch, part) in partial.iter_mut().zip(&ranking.parts) {
            for row in part {
                if merge.rerank.is_some() {
                    batch.insert(row.id.as_str(), true);
                }
                if !ranking.vector {
                    keyword.insert(row.id.as_str());
                }
            }
        }
        for row in &ranking.group_hits {
            let partition = routed_partition(&row.id, batches.len());
            batches[partition as usize].insert(row.id.as_str(), true);
            if !ranking.vector {
                keyword.insert(row.id.as_str());
            }
        }
    }
    for pin in merge
        .pinned
        .iter()
        .flatten()
        .filter(|pin| pin.index == item.index)
    {
        let partition = routed_partition(&pin.doc_id, batches.len());
        batches[partition as usize]
            .entry(&pin.doc_id)
            .or_insert(keyword.contains(pin.doc_id.as_str()));
    }
    remote.keyword = keyword.into_iter().map(str::to_owned).collect();
    fetch(target, item, None, batches, remote, budget).await?;
    if let Some(config) = &merge.rerank {
        for batch in &mut partial {
            batch.retain(|id, _| !remote.documents.contains_key(*id));
        }
        let fields = config
            .fields
            .iter()
            .map(|field| Value::String(target.fields.get(field).unwrap_or(field).clone()))
            .collect::<Vec<_>>();
        let projection = (!fields.is_empty()).then_some(Value::Array(fields));
        fetch(target, item, projection, partial, remote, budget).await?;
    }
    Ok(())
}

pub(super) async fn fetch_page<'a>(
    target: &Target,
    item: &SearchTarget,
    ids: impl Iterator<Item = &'a str>,
    remote: &mut RemoteDocuments,
    budget: &mut Budget,
) -> ClusterResult<()> {
    let mut batches = vec![BTreeMap::new(); target.sources.len()];
    for id in ids {
        if remote.documents.contains_key(id) && !remote.partial.remove(id) {
            continue;
        }
        let partition = routed_partition(id, batches.len());
        batches[partition as usize].insert(id, true);
    }
    fetch(target, item, None, batches, remote, budget).await
}

async fn fetch(
    target: &Target,
    item: &SearchTarget,
    fields: Option<Value>,
    batches: Vec<BTreeMap<&str, bool>>,
    remote: &mut RemoteDocuments,
    budget: &mut Budget,
) -> ClusterResult<()> {
    let vectors = fields.is_none() && target.fetch_vectors;
    for (source, batch) in target.sources.iter().zip(batches) {
        let ids: Vec<_> = batch.keys().copied().collect();
        for chunk in ids.chunks(FETCH_GROUP_DOCUMENT_IDS) {
            budget.charge(chunk.len())?;
            let components = fields.is_none()
                && item.query.include_score_components == Some(true)
                && chunk.iter().any(|id| remote.keyword.contains(*id));
            let mut body: Map = [
                (
                    "ids",
                    Value::Array(chunk.iter().copied().map(Value::from).collect()),
                ),
                ("vectors", Value::Bool(vectors)),
                ("includeScoreComponents", Value::Bool(components)),
            ]
            .into_iter()
            .collect();
            if let Some(projection) = &fields {
                body.insert("fields", projection.clone());
                remote
                    .partial
                    .extend(chunk.iter().copied().map(str::to_owned));
            }
            let answer = source.send("fetch", body, budget).await?;
            decode_scores(&answer, remote)?;
            let mut expected: HashSet<_> = chunk.iter().copied().collect();
            for (id, doc) in validate_fetch_result_payload(answer).map_err(|_| malformed())? {
                if !expected.remove(id.as_str())
                    || components
                        && remote.keyword.contains(id.as_str())
                        && !remote.components.contains_key(&id)
                {
                    return Err(malformed());
                }
                remote.documents.insert(id, Arc::new(doc));
            }
            if expected.into_iter().any(|id| batch[id]) {
                return Err(ClusterError::new(
                    codes::SEARCH_CONTEXT_MISSING,
                    "A ranked document is missing",
                ));
            }
        }
    }
    Ok(())
}
