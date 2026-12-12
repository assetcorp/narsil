use super::{Bound, bound_values, hybrid_bound, keyed, rerank_bound, write_bound};
use crate::engine::query::constants::DEFAULT_RANK_CONSTANT;
use crate::engine::query::cursor::signature::{direction_name, mode_name};
use crate::engine::query::multi::constants::MAX_BINDING_BYTES;
use crate::ordering::default_sort_mode;
use crate::{ErrorCode, MergeOptions, MultiQuery, NarsilError, QueryParams, Ranking, Result};
use sha2::{Digest, Sha256};

fn query(params: &QueryParams) -> Bound<'_> {
    let keys = [
        "term",
        "fields",
        "filters",
        "boost",
        "minScore",
        "termMatch",
        "tolerance",
        "prefixLength",
        "prefix",
        "partialWords",
        "exact",
        "pinned",
        "mode",
        "hybrid",
        "vector",
        "scoring",
        "bm25",
    ];
    Bound::Map(
        keys.into_iter()
            .zip(bound_values(params))
            .filter(|(k, v)| {
                !matches!(v, Bound::Absent) && (*k != "scoring" || params.scoring.is_some())
            })
            .map(|(k, v)| (k.to_owned(), v))
            .collect(),
    )
}

fn options(merge: &MergeOptions) -> Bound<'_> {
    let ranking = merge.ranking.unwrap_or_default();
    keyed(vec![
        (
            "ranking",
            merge
                .sort
                .is_none()
                .then_some(Bound::Text(if ranking == Ranking::Rank {
                    "rank"
                } else {
                    "score"
                })),
        ),
        (
            "k",
            (ranking == Ranking::Rank).then_some(Bound::Number(
                merge.k.map(f64::from).unwrap_or(DEFAULT_RANK_CONSTANT),
            )),
        ),
        (
            "sort",
            merge.sort.as_ref().map(|sort| {
                Bound::List(
                    sort.iter()
                        .map(|s| {
                            Bound::List(vec![
                                Bound::Text(&s.field),
                                Bound::Text(direction_name(s.direction)),
                                Bound::Text(mode_name(
                                    s.mode.unwrap_or(default_sort_mode(s.direction)),
                                )),
                            ])
                        })
                        .collect(),
                )
            }),
        ),
        ("hybrid", merge.hybrid.as_ref().map(hybrid_bound)),
        ("rerank", merge.rerank.as_ref().map(rerank_bound)),
        (
            "pinned",
            merge.pinned.as_ref().map(|pins| {
                Bound::List(
                    pins.iter()
                        .map(|p| {
                            keyed(vec![
                                ("index", Some(Bound::Text(&p.index))),
                                ("docId", Some(Bound::Text(&p.doc_id))),
                                ("position", Some(Bound::Number(p.position as f64))),
                            ])
                        })
                        .collect(),
                )
            }),
        ),
    ])
}

pub fn merged_binding(request: &MultiQuery, identities: &[String]) -> Result<String> {
    if identities.len() != request.searches.len() {
        return Err(NarsilError::new(
            ErrorCode::MULTI_SEARCH_NOT_READY,
            "Every search requires an index identity",
        ));
    }
    let entries = request
        .searches
        .iter()
        .zip(identities)
        .map(|(item, id)| {
            let fields = item
                .field_map
                .iter()
                .flatten()
                .map(|(k, v)| (k.clone(), Bound::Text(v)))
                .collect();
            Bound::List(vec![
                Bound::Text(&item.index),
                Bound::Text(id),
                Bound::Map(fields),
                Bound::Number(item.weight.unwrap_or(1.)),
                query(&item.query),
            ])
        })
        .collect();
    let empty = MergeOptions::default();
    let bound = Bound::List(vec![
        Bound::Text("multi-search"),
        Bound::Number(1.),
        Bound::List(entries),
        options(request.merge.as_ref().unwrap_or(&empty)),
    ]);
    let mut bytes = Vec::new();
    write_bound(&mut bytes, &bound);
    if bytes.len() > MAX_BINDING_BYTES {
        return Err(NarsilError::new(
            ErrorCode::SEARCH_WORK_CAP_EXCEEDED,
            "The search exceeds the cursor binding limit",
        ));
    }
    use std::fmt::Write;
    let mut hex = String::with_capacity(64);
    for byte in Sha256::digest(&bytes) {
        let _ = write!(hex, "{byte:02x}");
    }
    Ok(hex)
}
