use super::{Budget, Target, malformed};
use crate::constants::{FETCH_GROUP_DOCUMENT_IDS, MAX_SAFE_INTEGER};
use crate::data::routed_partition;
use crate::error::ClusterResult;
use crate::query::{
    routing::oversampled_shard_size, search_answer::WireGroupEntry, wire_query::WireQuery,
};
use narsil::{
    Value,
    partitions::{MultiRow, RemoteRanking, merged_totals},
};
use std::collections::HashSet;

pub(super) fn append(
    ranking: &mut RemoteRanking,
    groups: Option<Vec<WireGroupEntry>>,
    params: &WireQuery,
    partition: u32,
    count: usize,
    budget: &mut Budget,
) -> ClusterResult<()> {
    let Some(config) = params.group.as_ref() else {
        if groups.is_some() {
            return Err(malformed());
        }
        return Ok(());
    };
    let groups = groups.ok_or_else(malformed)?;
    if config
        .limit
        .is_some_and(|n| groups.len() > oversampled_shard_size(n))
    {
        return Err(malformed());
    }
    let mut ids = HashSet::new();
    for group in groups {
        budget.charge(group.scored.len())?;
        if group.scored.is_empty()
            || group.scored.len() > config.max_per_group
            || config
                .fields
                .iter()
                .any(|field| !group.values.contains_key(field))
        {
            return Err(malformed());
        }
        for row in group.scored {
            if !ids.insert(row.doc_id.clone())
                || routed_partition(&row.doc_id, count) != partition
                || params.sort.as_ref().map(Vec::len) != row.sort_values.as_ref().map(Vec::len)
            {
                return Err(malformed());
            }
            ranking.group_hits.push(MultiRow {
                id: row.doc_id,
                score: row.score.ok_or_else(malformed)?,
                sort_values: row.sort_values,
            });
        }
    }
    Ok(())
}

pub(super) async fn ranks(
    target: &Target,
    ranking: &RemoteRanking,
    budget: &mut Budget,
) -> ClusterResult<Vec<u64>> {
    let mut ranks = ranking.known_group_ranks(target.params.limit)?;
    let missing: Vec<_> = ranks
        .iter()
        .enumerate()
        .filter_map(|(i, &rank)| (rank == 0).then_some(i))
        .collect();
    for batch in missing.chunks(FETCH_GROUP_DOCUMENT_IDS) {
        budget.charge(batch.len().saturating_mul(target.sources.len()))?;
        let entries = batch
            .iter()
            .map(|&i| {
                let row = &ranking.group_hits[i];
                Value::Object(
                    [
                        ("docId", Value::String(row.id.clone())),
                        ("score", Value::from(row.score)),
                        ("sortValues", Value::Null),
                    ]
                    .into_iter()
                    .collect(),
                )
            })
            .collect();
        let body = [
            (
                "mode",
                Value::from(if ranking.vector { "vector" } else { "fulltext" }),
            ),
            ("entries", Value::Array(entries)),
        ]
        .into_iter()
        .collect::<narsil::Map>();
        let mut counts = vec![1; batch.len()];
        for (source, &matches) in target.sources.iter().zip(&ranking.counts) {
            let response = source.send("ranks", body.clone(), budget).await?;
            let Some(Value::Array(values)) = response.get("preceding") else {
                return Err(malformed());
            };
            if values.len() != batch.len() {
                return Err(malformed());
            }
            for value in values {
                let Value::Number(n) = value else {
                    return Err(malformed());
                };
                if n.fract() != 0.0
                    || !(0.0..=MAX_SAFE_INTEGER as f64).contains(n)
                    || *n as u64 > matches
                {
                    return Err(malformed());
                }
                counts.push(*n as u64);
            }
        }
        for (&i, rank) in batch.iter().zip(merged_totals(&counts, batch.len())?) {
            ranks[i] = rank;
        }
    }
    Ok(ranks)
}
