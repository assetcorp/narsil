use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use super::call::score_documents;
use super::order::{Reordered, placed_hits, reorder_by_rerank};
use super::plan::RerankPlan;
use crate::Map;
use crate::engine::index::IndexState;
use crate::engine::query::documents::QuerySnapshots;
use crate::engine::query::embedded::EmbeddedQuery;
use crate::engine::query::highlight::highlight_hits;
use crate::engine::query::pagination::{PositionWindow, page_by_position};
use crate::engine::query::params::{Pin, QueryParams};
use crate::engine::query::projection::{Projection, Shape, project_document};
use crate::engine::query::results::{GroupResult, HighlightMatch, Hit, QueryResult};
use crate::error::Result;

/// What a reranked query keeps from its first stage to build its page once the rerank adapter has ordered its best
/// hits: the pins it places, the page it cuts, and the counts, facets, and groups that the first stage gave.
pub(super) struct StagedPage {
    pub(super) candidates: PageDocuments,
    pub(super) pins: Option<Vec<Pin>>,
    pub(super) binding: String,
    pub(super) start: usize,
    pub(super) limit: usize,
    pub(super) summary: QueryResult,
}

/// A reranked query whose first stage ranked its hits while a read held the index, and which waits for the rerank
/// adapter to score the best of them. The engine asks the adapter for those scores while it holds no index, so an
/// adapter can search or restore the index that the query reads.
pub(crate) struct AwaitingScores<'a> {
    pub(super) ranked_on: Arc<IndexState>,
    pub(super) embedded: EmbeddedQuery<'a>,
    pub(super) plan: RerankPlan,
    pub(super) ranked: Vec<Hit>,
    pub(super) texts: Vec<String>,
    pub(super) page: StagedPage,
}

impl<'a> AwaitingScores<'a> {
    /// Returns the scores that the rerank adapter gives the texts of the best hits, in the order of those hits.
    pub(crate) fn score(&mut self) -> Result<Vec<f64>> {
        let texts = std::mem::take(&mut self.texts);
        score_documents(
            self.ranked_on.vectors.adapters(),
            &self.plan.adapter,
            &self.plan.query,
            texts,
        )
    }

    /// Reports whether `index`, which a read holds now, is the index that the first stage ranked the hits of.
    pub(crate) fn ranked_on(&self, index: &IndexState) -> bool {
        std::ptr::eq(index, Arc::as_ptr(&self.ranked_on))
    }

    pub(crate) fn finish(self: Box<Self>, scores: Vec<f64>) -> Result<QueryResult> {
        let awaiting = *self;
        let window_size = scores.len();
        let ordered = reorder_by_rerank(awaiting.ranked, window_size, &scores);
        finish_page(awaiting.page, ordered)
    }

    /// Returns the embedded query that the first stage ran, so that a query that runs again on an index that a
    /// restore put under the name embeds its text again only where that index has another embedding adapter.
    pub(crate) fn into_embedded(self: Box<Self>) -> EmbeddedQuery<'a> {
        self.embedded
    }
}

fn projected(
    index: &IndexState,
    snapshots: &QuerySnapshots,
    id: &str,
    projection: &Projection,
) -> Result<Option<Arc<Map>>> {
    if matches!(projection.shape, Shape::Nothing) {
        return Ok(Some(Arc::default()));
    }
    Ok(snapshots
        .document(index, id, None, projection)?
        .map(|doc| match projection.shape {
            Shape::Full => doc,
            _ => Arc::new(project_document(&doc, &projection.shape)),
        }))
}

pub(in crate::engine::query) fn page_candidates<'a, T, K: Eq + std::hash::Hash + 'a>(
    page: &'a [T],
    window: &'a [T],
    key: impl Fn(&'a T) -> K + 'a,
) -> impl Iterator<Item = &'a T> + 'a {
    let keys: HashSet<_> = page.iter().map(&key).collect();
    let intersects = !keys.is_empty() && window.iter().any(|hit| keys.contains(&key(hit)));
    page.iter().chain(
        window
            .iter()
            .take(if intersects { window.len() } else { 0 })
            .filter(move |hit| !keys.contains(&key(hit))),
    )
}

struct PageDocument {
    document: Arc<Map>,
    highlights: Option<Vec<(String, HighlightMatch)>>,
}

#[derive(Default)]
pub(in crate::engine::query) struct PageDocuments(HashMap<String, PageDocument>);

impl PageDocuments {
    pub(in crate::engine::query) fn read<'a>(
        index: &IndexState,
        snapshots: &QuerySnapshots,
        params: &QueryParams,
        projection: &Projection,
        ids: impl Iterator<Item = &'a str>,
    ) -> Result<Self> {
        let mut documents = HashMap::new();
        let mut hits = Vec::new();
        for id in ids {
            let Some(document) = projected(index, snapshots, id, projection)? else {
                continue;
            };
            if params.highlight.is_some() {
                hits.push(Hit {
                    id: id.to_owned(),
                    document: Arc::unwrap_or_clone(document),
                    ..Hit::default()
                });
            } else {
                documents.insert(
                    id.to_owned(),
                    PageDocument {
                        document,
                        highlights: None,
                    },
                );
            }
        }
        if params.highlight.is_some() {
            highlight_hits(
                index,
                &snapshots.layout,
                &snapshots.partitions,
                params,
                &mut hits,
                projection,
            )?;
            for hit in hits {
                documents.insert(
                    hit.id,
                    PageDocument {
                        document: Arc::new(hit.document),
                        highlights: hit.highlights,
                    },
                );
            }
        }
        Ok(Self(documents))
    }

    pub(in crate::engine::query) fn fill(&mut self, hit: &mut Hit) -> Result<()> {
        let held = self.0.remove(&hit.id).ok_or_else(|| {
            crate::NarsilError::new(crate::ErrorCode::RERANK_FAILED, "Missing reranked document")
        })?;
        hit.document = Arc::unwrap_or_clone(held.document);
        hit.highlights = held.highlights;
        Ok(())
    }
}

impl StagedPage {
    pub(super) fn prepare_groups(
        &mut self,
        index: &IndexState,
        snapshots: &QuerySnapshots,
        projection: &Projection,
    ) -> Result<()> {
        for group in self.summary.groups.iter_mut().flatten() {
            for mut hit in std::mem::take(&mut group.hits) {
                if let Some(document) = projected(index, snapshots, &hit.id, projection)? {
                    hit.document = Arc::unwrap_or_clone(document);
                    group.hits.push(hit);
                }
            }
        }
        Ok(())
    }
}

pub(super) fn finish_page(page: StagedPage, ordered: Reordered) -> Result<QueryResult> {
    let StagedPage {
        mut candidates,
        pins,
        binding,
        start,
        limit,
        summary,
    } = page;
    let mut placed = placed_hits(&ordered.hits, pins.as_deref())?;
    let pinned_ids: Option<HashSet<&str>> = pins
        .as_ref()
        .map(|pins| pins.iter().map(|pin| pin.doc_id.as_str()).collect());
    let organic: Vec<&str> = ordered.hits.iter().map(|hit| hit.id.as_str()).collect();
    let cut = page_by_position(
        &placed,
        &organic,
        &PositionWindow {
            start,
            limit,
            pinned_ids: pinned_ids.as_ref(),
            binding: &binding,
        },
    );
    let mut hits: Vec<_> = placed.drain(cut.range).collect();
    for hit in &mut hits {
        candidates.fill(hit)?;
    }
    let mut groups = summary.groups;
    share_highlights(&mut groups, &hits, &ordered.shared_ids, pinned_ids.as_ref());
    Ok(QueryResult {
        hits,
        cursor: cut.cursor,
        groups,
        ..summary
    })
}

fn share_highlights(
    groups: &mut Option<Vec<GroupResult>>,
    page: &[Hit],
    shared_ids: &HashSet<String>,
    pinned_ids: Option<&HashSet<&str>>,
) {
    for group in groups.iter_mut().flatten() {
        for hit in group.hits.iter_mut() {
            let shared = shared_ids.contains(&hit.id)
                && pinned_ids.is_none_or(|ids| !ids.contains(hit.id.as_str()));
            if !shared {
                continue;
            }
            if let Some(found) = page.iter().find(|held| held.id == hit.id) {
                hit.highlights = found.highlights.clone();
            }
        }
    }
}
