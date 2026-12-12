use super::{Budget, Target, malformed};
use crate::constants::MAX_SAFE_INTEGER;
use crate::error::ClusterResult;
use crate::query::dfs_stats::{GlobalStatistics, StatsAnswer, validate_stats_result_payload};
use narsil::{Value, partitions::merged_totals};
use std::collections::{BTreeMap, BTreeSet};

fn count(n: f64) -> bool {
    n.fract() == 0.0 && (0.0..=MAX_SAFE_INTEGER as f64).contains(&n)
}

pub(super) fn decode(value: Option<Value>) -> ClusterResult<StatsAnswer> {
    let Some(Value::Object(map)) = value else {
        return Err(malformed());
    };
    let row = validate_stats_result_payload(map).map_err(|_| malformed())?;
    if !count(row.total_documents)
        || row
            .doc_frequencies
            .values()
            .any(|n| !count(*n) || *n > row.total_documents)
        || row.total_field_lengths.values().any(|n| !count(*n))
    {
        return Err(malformed());
    }
    Ok(row)
}

pub(super) async fn collect(
    targets: &mut [Target],
    shared: bool,
    budget: &mut Budget,
) -> ClusterResult<()> {
    if shared {
        return group(targets, budget).await;
    }
    for target in targets {
        group(std::slice::from_mut(target), budget).await?;
    }
    Ok(())
}

async fn group(targets: &mut [Target], budget: &mut Budget) -> ClusterResult<()> {
    let mut tokens = BTreeSet::new();
    let mut paths = BTreeSet::new();
    let mut partitions = 0usize;
    for target in targets.iter() {
        let common: BTreeMap<_, _> = target
            .fields
            .iter()
            .map(|(field, path)| (path, field))
            .collect();
        for row in &target.stats {
            partitions += 1;
            tokens.extend(row.doc_frequencies.keys().chain(&row.expanded).cloned());
            paths.extend(
                row.total_field_lengths
                    .keys()
                    .map(|p| common.get(p).copied().unwrap_or(p).clone()),
            );
        }
    }
    if partitions == 0 {
        return Ok(());
    }
    let width = 1 + tokens.len() + paths.len();
    let cells = width.saturating_mul(partitions);
    budget.charge(cells)?;
    let mut values = Vec::with_capacity(cells);
    for target in targets.iter_mut() {
        for (row, source) in target.stats.iter_mut().zip(&target.sources) {
            let missing: Vec<_> = tokens
                .iter()
                .filter(|t| !row.doc_frequencies.contains_key(*t))
                .collect();
            if !missing.is_empty() {
                let terms = Value::Array(
                    missing
                        .iter()
                        .map(|t| Value::String((*t).clone()))
                        .collect(),
                );
                let answer = source
                    .send("stats", [("tokens", terms)].into_iter().collect(), budget)
                    .await?;
                let Some(Value::Object(frequencies)) = answer.get("docFrequencies") else {
                    return Err(malformed());
                };
                for token in missing {
                    let Some(Value::Number(n)) = frequencies.get(token) else {
                        return Err(malformed());
                    };
                    if !count(*n) || *n > row.total_documents {
                        return Err(malformed());
                    }
                    row.doc_frequencies.insert(token.clone(), *n);
                }
            }
            values.push(row.total_documents as u64);
            for token in &tokens {
                values.push(row.doc_frequencies[token] as u64);
            }
            for path in &paths {
                let local = target.fields.get(path).unwrap_or(path);
                values.push(
                    row.total_field_lengths
                        .get(local)
                        .copied()
                        .unwrap_or_default() as u64,
                );
            }
        }
    }
    let totals = merged_totals(&values, width)?;
    let documents = totals[0] as f64;
    let frequencies: BTreeMap<_, _> = tokens
        .iter()
        .cloned()
        .zip(totals[1..].iter().map(|v| *v as f64))
        .collect();
    for target in targets.iter_mut().filter(|t| !t.stats.is_empty()) {
        let mut stats = GlobalStatistics {
            total_documents: documents,
            doc_frequencies: frequencies.clone(),
            ..Default::default()
        };
        for (path, n) in paths.iter().zip(&totals[tokens.len() + 1..]) {
            let field = target.fields.get(path).unwrap_or(path);
            stats.total_field_lengths.insert(field.clone(), *n as f64);
            stats
                .average_field_lengths
                .insert(field.clone(), *n as f64 / documents.max(1.0));
        }
        target.global = Some(stats.to_value());
    }
    Ok(())
}
