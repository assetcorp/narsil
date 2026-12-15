mod groups;
mod hybrid;
mod partition_payload;
mod rerank;

pub use partition_payload::PartitionPayload;

use std::cmp::Ordering;

pub use groups::{
    GroupMergeRequest, MergedGroup, ValueGroups, fold_group_reducer, group_identities, merge_groups,
};
pub use hybrid::{
    HYBRID_VECTOR_RESCORE_WINDOW, HybridFusion, PositionedPage, fuse_hybrid_rankings, hybrid_depth,
    page_hybrid_by_position, require_hybrid_page_within, resolve_hybrid_fusion,
};
pub use rerank::{
    CheckedRerank, RerankHost, check_rerank, page_hits_by_position, place_pinned_hits,
    reorder_hits_by_rerank, rerank_first_stage_depth, rerank_text,
};

use crate::config::{Bm25Params, validate_bm25_params};
use crate::engine::query::cursor::{
    PageCursor, decode_matching_cursor, encode_page_cursor, list_binding, query_binding_of,
    sort_signature_of,
};
use crate::engine::query::facets::merge_bucket_lists;
use crate::engine::query::grouping::hits_kept_per_group;
use crate::engine::query::pinned::{Placed, deduped_pins, place_pins_within};
use crate::engine::{Pin, QueryParams, SortDirection, SortField};
use crate::error::{ErrorCode, NarsilError, Result};
use crate::ordering::{KeyBatch, OwnedSortValue};
use crate::schema::CompiledSchema;
use crate::search::rankings::{RankedEntry, merge_rankings, merge_sorted};
use crate::value::Value;

pub fn hits_kept_by_group(max_per_group: Option<usize>) -> usize {
    hits_kept_per_group(max_per_group)
}

pub fn validate_query_bm25(bm25: &Bm25Params, schema: &Value) -> Result<()> {
    let Value::Object(definition) = schema else {
        return Err(NarsilError::new(
            ErrorCode::CONFIG_INVALID,
            "An index schema must be an object",
        ));
    };
    let compiled = CompiledSchema::of(definition.clone())?;
    validate_bm25_params(bm25, &compiled, ErrorCode::SEARCH_INVALID_FIELD, true)
}

#[derive(Debug, Clone, PartialEq)]
pub struct CoordinatedCursor {
    pub anchor: String,
    pub score: Option<f64>,
    pub sort_key: Option<Vec<Value>>,
    pub sort_signature: Option<String>,
    pub depth: u64,
    pub binding: String,
}

impl From<PageCursor> for CoordinatedCursor {
    fn from(cursor: PageCursor) -> CoordinatedCursor {
        CoordinatedCursor {
            anchor: cursor.anchor,
            score: cursor.score,
            sort_key: cursor.sort_key,
            sort_signature: cursor.sort_signature,
            depth: cursor.depth,
            binding: cursor.binding,
        }
    }
}

pub fn encode_cursor(cursor: CoordinatedCursor) -> String {
    encode_page_cursor(&PageCursor {
        anchor: cursor.anchor,
        score: cursor.score,
        sort_key: cursor.sort_key,
        sort_signature: cursor.sort_signature,
        depth: cursor.depth,
        binding: cursor.binding,
    })
}

pub fn decode_cursor(
    cursor: &str,
    signature: Option<&str>,
    score_anchored: bool,
    binding: &str,
) -> Result<CoordinatedCursor> {
    decode_matching_cursor(cursor, signature, score_anchored, binding).map(CoordinatedCursor::from)
}

pub fn sort_signature(sort: Option<&[SortField]>) -> Result<Option<String>> {
    sort_signature_of(sort)
}

pub fn listing_binding(filters: Option<&Value>) -> String {
    list_binding(filters)
}

pub fn query_binding(params: &QueryParams) -> String {
    query_binding_of(params)
}

pub fn comparable_sort_value(value: &Value) -> Value {
    OwnedSortValue::of_cursor(value).cursor_value()
}

pub struct SortKeyOrder {
    ranks: crate::ordering::RankedKeys,
}

impl SortKeyOrder {
    pub fn new(keys: &[Vec<Value>]) -> Result<SortKeyOrder> {
        let width = keys.iter().map(Vec::len).max().unwrap_or(0);
        let mut batch = KeyBatch::new(width);
        for key in keys {
            let owned: Vec<OwnedSortValue> = key.iter().map(OwnedSortValue::of_cursor).collect();
            batch.push_key(&owned)?;
        }
        Ok(SortKeyOrder {
            ranks: batch.ranked()?,
        })
    }

    pub fn compare(&self, left: usize, right: usize, directions: &[SortDirection]) -> Ordering {
        self.ranks.compare(left, right, directions)
    }
}

struct RankedReference {
    score: f64,
    id: String,
    list: usize,
    index: usize,
}

impl RankedEntry for RankedReference {
    fn ranking_score(&self) -> f64 {
        self.score
    }

    fn ranking_id(&self) -> &str {
        &self.id
    }
}

pub fn merge_scored(
    lists: &[Vec<(Option<f64>, &str)>],
    limit: usize,
) -> Result<Vec<(usize, usize)>> {
    let references: Vec<Vec<RankedReference>> = lists
        .iter()
        .enumerate()
        .map(|(list, entries)| {
            entries
                .iter()
                .enumerate()
                .map(|(index, (score, id))| RankedReference {
                    score: score.unwrap_or(f64::NEG_INFINITY),
                    id: (*id).to_string(),
                    list,
                    index,
                })
                .collect()
        })
        .collect();
    Ok(merge_rankings(references, Some(limit))?
        .into_iter()
        .map(|entry| (entry.list, entry.index))
        .collect())
}

pub fn merge_ranked_lists(bounds: &[usize], ranks: &[u32], limit: usize) -> Result<Vec<usize>> {
    merge_sorted(bounds, ranks, limit)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MergedFacetBuckets {
    pub buckets: Vec<(String, u32)>,
    pub error_bound: u32,
    pub undercount: u32,
}

pub fn merge_facet_buckets(
    lists: &[Vec<(String, u32)>],
    bounds: &[u32],
    ascending: bool,
    limit: Option<usize>,
) -> Result<MergedFacetBuckets> {
    let undercount = bounds
        .iter()
        .try_fold(0u32, |sum, bound| sum.checked_add(*bound))
        .ok_or_else(|| {
            NarsilError::new(
                ErrorCode::CONFIG_INVALID,
                "The facet error bounds exceed the merge layout",
            )
        })?;
    let merged = merge_bucket_lists(lists, bounds, ascending, limit)?;
    Ok(MergedFacetBuckets {
        buckets: merged.buckets,
        error_bound: merged.error_bound,
        undercount,
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PinnedPlace {
    Ranked(usize),
    Pin(usize),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PinnedPlacement {
    pub order: Vec<PinnedPlace>,
    pub pins: Vec<Pin>,
    pub ranked: Vec<Option<usize>>,
}

pub fn place_pins(
    ranked_ids: &[String],
    pins: &[Pin],
    depth: Option<usize>,
) -> Result<PinnedPlacement> {
    let deduped = deduped_pins(pins);
    let (placed, _) = place_pins_within(
        ranked_ids.iter().map(String::as_str),
        ranked_ids.len(),
        &deduped,
        depth,
    )?;
    let ranked = deduped
        .iter()
        .map(|pin| ranked_ids.iter().position(|id| *id == pin.doc_id))
        .collect();
    Ok(PinnedPlacement {
        order: placed
            .into_iter()
            .map(|place| match place {
                Placed::Ranked(at) => PinnedPlace::Ranked(at),
                Placed::Pin(at) => PinnedPlace::Pin(at),
            })
            .collect(),
        pins: deduped.into_iter().cloned().collect(),
        ranked,
    })
}
