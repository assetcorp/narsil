mod constants;
mod filtered;
mod projection;
mod seek;
mod sorted;

use std::sync::Arc;
use std::time::{Duration, Instant};

use super::constants::DEFAULT_PAGE_SIZE;
use super::cursor::{
    PageCursor, decode_matching_cursor, encode_page_cursor, list_binding, sort_signature_of,
};
use super::params::{DocumentProjection, SortField};
use super::projection::resolve_projection;
use super::require_within_result_window;
use super::validate::require_sortable_fields;
use crate::engine::Narsil;
use crate::engine::index::IndexState;
use crate::error::Result;
use crate::index::partition::PartitionSnapshot;
use crate::ordering::OwnedSortValue;
use crate::pattern::SearchLimits;
use crate::value::{Map, Value};
use constants::MIN_LIST_PAGE_SIZE;
use filtered::{require_listing_filter, segment_matcher};
use projection::listed_document;
use seek::{PartitionPage, SegmentMatcher, partition_candidates};
use sorted::{ListingPage, SortedRequest, sorted_listing};

#[derive(Debug, Clone, Default)]
pub struct ListParams {
    pub cursor: Option<String>,
    pub limit: Option<usize>,
    pub filters: Option<Value>,
    pub document: Option<DocumentProjection>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ListedDocument {
    pub id: String,
    pub document: Map,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ListResult {
    pub documents: Vec<ListedDocument>,
    pub cursor: Option<String>,
    pub total: u64,
    pub elapsed: Duration,
}

fn list_page_size(limit: Option<usize>) -> Result<usize> {
    let size = limit.unwrap_or(DEFAULT_PAGE_SIZE).max(MIN_LIST_PAGE_SIZE);
    require_within_result_window(size, 0)?;
    Ok(size)
}

fn id_order_page(
    snapshots: &[Arc<PartitionSnapshot>],
    anchor: Option<&str>,
    matcher: Option<&SegmentMatcher<'_>>,
    limit: usize,
    binding: &str,
) -> Result<ListingPage> {
    let wanted = limit + 1;
    let mut ids = Vec::new();
    let mut total = 0u64;
    for snapshot in snapshots {
        let page = partition_candidates(snapshot, anchor, matcher, wanted)?;
        total += page.total;
        ids.extend(page.ids);
    }
    ids.sort_unstable();
    ids.dedup();
    let more_follow = ids.len() > limit;
    ids.truncate(limit);
    let cursor = match ids.last() {
        Some(last) if more_follow => Some(encode_page_cursor(&PageCursor {
            anchor: last.clone(),
            score: None,
            sort_key: None,
            sort_signature: None,
            depth: 0,
            binding: binding.to_string(),
        })),
        _ => None,
    };
    Ok(ListingPage {
        page: PartitionPage { ids, total },
        cursor,
    })
}

fn listed_page(
    index: &IndexState,
    params: &ListParams,
    sort: &[SortField],
    limits: &SearchLimits,
    partition_ids: Option<&[u32]>,
) -> Result<ListResult> {
    let started = Instant::now();
    let limit = list_page_size(params.limit)?;
    let signature = sort_signature_of(Some(sort))?;
    require_sortable_fields(index, Some(sort))?;
    let matcher = segment_matcher(index, params.filters.as_ref(), limits)?;
    let projection = resolve_projection(params.document.as_ref(), index);
    let binding = list_binding(params.filters.as_ref());
    let cursor = match &params.cursor {
        None => None,
        Some(text) => Some(decode_matching_cursor(
            text,
            signature.as_deref(),
            false,
            &binding,
        )?),
    };
    require_listing_filter(params.filters.as_ref())?;
    let snapshots: Vec<Arc<PartitionSnapshot>> = index
        .partitions()
        .iter()
        .enumerate()
        .filter(|(position, _)| {
            partition_ids.is_none_or(|listed| {
                listed
                    .iter()
                    .any(|&partition_id| partition_id as usize == *position)
            })
        })
        .map(|(_, partition)| partition.snapshot())
        .collect();
    let listing = match &signature {
        None => id_order_page(
            &snapshots,
            cursor.as_ref().map(|cursor| cursor.anchor.as_str()),
            matcher.as_deref(),
            limit,
            &binding,
        )?,
        Some(signature) => sorted_listing(
            &snapshots,
            matcher.as_deref(),
            &SortedRequest {
                sort,
                signature,
                binding: &binding,
                anchor: cursor.map(|cursor| {
                    let key = cursor.sort_key.unwrap_or_default();
                    (
                        cursor.anchor,
                        key.iter().map(OwnedSortValue::of_cursor).collect(),
                    )
                }),
                limit,
            },
        )?,
    };
    let ListingPage {
        page: PartitionPage { ids, total },
        cursor,
    } = listing;
    let mut documents = Vec::with_capacity(ids.len());
    for id in ids {
        if let Some(document) = listed_document(index, &id, &projection)? {
            documents.push(ListedDocument { id, document });
        }
    }
    Ok(ListResult {
        documents,
        cursor,
        total,
        elapsed: started.elapsed(),
    })
}

impl Narsil {
    pub fn list_documents(&self, index: &str, params: &ListParams) -> Result<ListResult> {
        self.inner.read_index(index, |current| {
            listed_page(current, params, &[], &self.inner.search_limits, None)
        })
    }

    #[doc(hidden)]
    pub fn list_partitions(
        &self,
        index: &str,
        params: &ListParams,
        sort: &[SortField],
        partition_ids: &[u32],
    ) -> Result<ListResult> {
        self.inner.read_index(index, |current| {
            listed_page(
                current,
                params,
                sort,
                &self.inner.search_limits,
                Some(partition_ids),
            )
        })
    }

    pub fn list_documents_sorted(
        &self,
        index: &str,
        params: &ListParams,
        sort: &[SortField],
    ) -> Result<ListResult> {
        self.inner.read_index(index, |current| {
            listed_page(current, params, sort, &self.inner.search_limits, None)
        })
    }
}
