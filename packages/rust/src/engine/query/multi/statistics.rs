use super::super::{
    bm25::merged_bm25,
    confined::{PartitionQuery, SuppliedStatistics},
    constants::{DEFAULT_FUZZY_PREFIX_LENGTH, HYBRID_RESCORE_WINDOW},
    fulltext::{TextSearch, analyse_text, partition_terms},
};
use super::{
    Control, MergeOptions, QueryRun, Ranking, SearchPlan, budget, incompatible, native,
    prepare::Target,
};
use crate::config::{DEFAULT_BM25_B, DEFAULT_BM25_K1};
use crate::search::stats::partition_frequency;
use crate::{Result, TermMatch};
use std::collections::{BTreeMap, BTreeSet, HashMap};

fn fields(t: &Target) -> BTreeMap<String, (f64, f64, f64)> {
    let q = &t.params;
    let params = merged_bm25(q.bm25.as_ref(), t.index.config().bm25.as_ref());
    let mut result = BTreeMap::new();
    for field in &t.index.schema.fields {
        let path = &field.path;
        if !field.field_type.base.is_word_indexed()
            || q.fields.as_ref().is_some_and(|paths| !paths.contains(path))
        {
            continue;
        }
        let pair = params
            .fields
            .iter()
            .flatten()
            .find(|(k, _)| k == path)
            .map(|(_, v)| v);
        let k1 = pair
            .and_then(|p| p.k1)
            .or(params.k1)
            .unwrap_or(DEFAULT_BM25_K1);
        let b = pair
            .and_then(|p| p.b)
            .or(params.b)
            .unwrap_or(DEFAULT_BM25_B);
        let boost = q
            .boost
            .iter()
            .flatten()
            .find(|(k, _)| k == path)
            .map_or(1., |(_, v)| *v);
        result.insert(t.common(path).to_owned(), (boost, k1, b));
    }
    result
}

pub(super) fn compatible(
    first: &Target,
    other: &Target,
    left: &QueryRun<'_>,
    right: &QueryRun<'_>,
) -> bool {
    let a = &first.params;
    let b = &other.params;
    let l = &left.snapshots.layout;
    let r = &right.snapshots.layout;
    a.term.as_deref().unwrap_or_default() == b.term.as_deref().unwrap_or_default()
        && a.term_match.unwrap_or(TermMatch::Any) == b.term_match.unwrap_or(TermMatch::Any)
        && a.exact.unwrap_or_default() == b.exact.unwrap_or_default()
        && a.prefix.unwrap_or_default() == b.prefix.unwrap_or_default()
        && a.partial_words.unwrap_or_default() == b.partial_words.unwrap_or_default()
        && a.tolerance.unwrap_or_default() == b.tolerance.unwrap_or_default()
        && a.prefix_length.unwrap_or(DEFAULT_FUZZY_PREFIX_LENGTH)
            == b.prefix_length.unwrap_or(DEFAULT_FUZZY_PREFIX_LENGTH)
        && l.analyser.compatible(&r.analyser)
        && l.synonyms.rules == r.synonyms.rules
        && l.folding_language().is_some() == r.folding_language().is_some()
        && fields(first) == fields(other)
}

pub(super) fn collect(
    control: &Control<'_>,
    targets: &[Target],
    runs: &[QueryRun<'_>],
    merge: &MergeOptions,
) -> Result<Vec<Option<PartitionQuery>>> {
    let fixed = merge.hybrid.and_then(|h| h.depth).is_some();
    let mut result: Vec<_> = targets
        .iter()
        .map(|t| {
            (fixed && t.plan != SearchPlan::Text).then_some(PartitionQuery {
                rescore_window: Some(HYBRID_RESCORE_WINDOW),
                ..Default::default()
            })
        })
        .collect();
    if merge.sort.is_some() || merge.ranking == Some(Ranking::Rank) {
        return Ok(result);
    }
    let sources: Vec<_> = targets
        .iter()
        .enumerate()
        .filter_map(|(i, t)| (t.plan != SearchPlan::Vector).then_some(i))
        .collect();
    let Some(&first) = sources.first() else {
        return Ok(result);
    };
    let mut terms = BTreeSet::new();
    let mut paths = BTreeSet::new();
    let mut partitions = 0usize;
    for &at in &sources {
        control.check()?;
        let t = &targets[at];
        let run = &runs[at];
        if at != first && !compatible(&targets[first], t, &runs[first], run) {
            return Err(incompatible(
                "Shared keyword scores require matching analysis, terms, fields and BM25 settings",
            ));
        }
        let text = analyse_text(&t.index, &run.snapshots.layout, &t.params)?;
        let bm = merged_bm25(t.params.bm25.as_ref(), t.index.config().bm25.as_ref());
        for snapshot in &run.snapshots.partitions {
            partitions += 1;
            paths.extend(
                snapshot
                    .stats
                    .field_totals
                    .keys()
                    .map(|p| t.common(p).to_owned()),
            );
            if let Some(text) = &text {
                let search = TextSearch {
                    params: &t.params,
                    text,
                    bm25: &bm,
                    global: None,
                    collect: false,
                    without_hits: false,
                };
                terms.append(&mut partition_terms(snapshot, &search)?);
            }
            budget(partitions.saturating_mul(1 + terms.len() + paths.len()))?;
        }
    }
    let width = 1 + terms.len() + paths.len();
    let mut parts = Vec::with_capacity(partitions * width);
    for &at in &sources {
        let t = &targets[at];
        for snapshot in &runs[at].snapshots.partitions {
            control.check()?;
            parts.push(snapshot.stats.documents);
            for term in &terms {
                parts.push(partition_frequency(snapshot, term)?);
            }
            for path in &paths {
                let length = snapshot
                    .stats
                    .field_totals
                    .get(t.local(path))
                    .copied()
                    .unwrap_or_default();
                if !length.is_finite() || length < 0. || length.fract() != 0. {
                    return Err(super::capacity());
                }
                parts.push(length as u64);
            }
        }
    }
    let totals = native::totals(&parts, width)?;
    let total_documents = totals[0] as f64;
    let frequencies: HashMap<_, _> = terms
        .iter()
        .cloned()
        .zip(totals[1..].iter().map(|v| *v as f64))
        .collect();
    let averages = native::averages(totals[0], &totals[1 + terms.len()..])?;
    for at in sources {
        let average_field_lengths = paths
            .iter()
            .zip(&averages)
            .map(|(path, length)| (targets[at].local(path).to_owned(), *length))
            .collect();
        result[at]
            .get_or_insert_with(PartitionQuery::default)
            .global_stats = Some(SuppliedStatistics {
            total_documents,
            average_field_lengths,
            doc_frequencies: frequencies.clone(),
        });
    }
    Ok(result)
}
