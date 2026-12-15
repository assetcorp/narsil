use std::borrow::Cow;
use std::sync::Arc;

use super::constants::RESULT_WINDOW;
use super::documents::{Location, QuerySnapshots};
use super::gather::QueryRun;
use super::params::{QueryParams, SearchMode, VectorQuery};
use super::results::FacetResult;
use super::scope::QueryScope;
use crate::config::Metric;
use crate::engine::index::IndexState;
use crate::error::{ErrorCode, NarsilError, Result};
use crate::index::partition::PartitionSnapshot;
use crate::pattern::SearchStop;
use crate::search::components::ScoreComponents;
use crate::search::keyword::KeywordHit;
use crate::util::text::javascript_trim;
use crate::value::Value;
use crate::vector::search::VectorSearchOptions;

pub(crate) struct RankedHits {
    pub(crate) hits: Vec<KeywordHit>,
    pub(crate) total_matched: u64,
    pub(crate) exact: bool,
    pub(crate) facets: Option<Vec<(String, FacetResult)>>,
    pub(crate) locations: Vec<Option<Location>>,
    pub(crate) position_depth: Option<usize>,
}

impl RankedHits {
    pub(crate) fn empty() -> RankedHits {
        RankedHits {
            hits: Vec::new(),
            total_matched: 0,
            exact: true,
            facets: None,
            locations: Vec::new(),
            position_depth: None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SearchPlan {
    Text,
    Vector,
    Hybrid,
}

pub(crate) fn has_term(params: &QueryParams) -> bool {
    params
        .term
        .as_deref()
        .is_some_and(|term| !javascript_trim(term).is_empty())
}

fn mode_name(mode: Option<SearchMode>) -> &'static str {
    match mode {
        Some(SearchMode::Fulltext) => "fulltext",
        Some(SearchMode::Vector) => "vector",
        Some(SearchMode::Hybrid) => "hybrid",
        None => "undefined",
    }
}

pub(crate) fn plan_search(params: &QueryParams) -> Result<SearchPlan> {
    let term = has_term(params);
    let vector = params
        .vector
        .as_ref()
        .is_some_and(|clause| clause.value.is_some());
    let hybrid = params.mode == Some(SearchMode::Hybrid) || (term && vector);
    let vector_only = (params.mode == Some(SearchMode::Vector) || (vector && !term)) && !hybrid;
    let sorted = params.sort.as_ref().is_some_and(|sort| !sort.is_empty());
    if sorted && (hybrid || params.hybrid.is_some()) {
        let fields: Vec<&str> = params
            .sort
            .iter()
            .flatten()
            .map(|entry| entry.field.as_str())
            .collect();
        return Err(NarsilError::new(
            ErrorCode::SEARCH_INVALID_MODE,
            "A hybrid query cannot carry a sort, because fusion defines the order of hybrid results",
        )
        .with_details([("sort", Value::from(fields))]));
    }
    Ok(match (vector_only, hybrid) {
        (true, _) => SearchPlan::Vector,
        (_, true) => SearchPlan::Hybrid,
        _ => SearchPlan::Text,
    })
}

pub(crate) fn require_vector_searchable(
    index: &IndexState,
    params: &QueryParams,
    plan: SearchPlan,
) -> Result<()> {
    if plan == SearchPlan::Text {
        return Ok(());
    }
    let Some(clause) = &params.vector else {
        return Err(NarsilError::new(
            ErrorCode::SEARCH_INVALID_MODE,
            format!(
                "A \"{}\" query needs a vector clause naming the field to search",
                mode_name(params.mode)
            ),
        )
        .with_details(
            params
                .mode
                .map(|mode| ("mode", Value::from(mode_name(Some(mode))))),
        ));
    };
    if index.vectors.field(&clause.field).is_some() {
        return Ok(());
    }
    let vector_fields: Vec<&str> = index
        .vectors
        .fields()
        .iter()
        .map(|entry| entry.path.as_str())
        .collect();
    Err(NarsilError::new(
        ErrorCode::SEARCH_INVALID_FIELD,
        format!(
            "Field \"{}\" has no vector index, so a vector search cannot use it",
            clause.field
        ),
    )
    .with_details([
        ("field", Value::from(clause.field.as_str())),
        ("vectorFields", Value::from(vector_fields)),
    ]))
}

pub(crate) fn window_details(
    limit: usize,
    offset: usize,
    cursor_depth: usize,
) -> [(&'static str, Value); 4] {
    [
        ("limit", Value::from(limit)),
        ("offset", Value::from(offset)),
        ("cursorDepth", Value::from(cursor_depth)),
        ("window", Value::from(RESULT_WINDOW)),
    ]
}

pub(crate) fn vector_fetch_depth(
    limit: usize,
    offset: usize,
    cursor_depth: usize,
) -> Result<usize> {
    let reach = cursor_depth.saturating_add(offset).saturating_add(limit);
    if reach > RESULT_WINDOW {
        return Err(NarsilError::new(
            ErrorCode::SEARCH_RESULT_WINDOW_EXCEEDED,
            format!(
                "The engine pages a vector search through the first {RESULT_WINDOW} results, and this page ends at {reach}. Narrow the search with a filter or a similarity floor"
            ),
        )
        .with_details(window_details(limit, offset, cursor_depth)));
    }
    Ok((reach + 1).min(RESULT_WINDOW))
}

pub(crate) struct VectorLeg {
    pub(crate) hits: Vec<KeywordHit>,
    pub(crate) matched: u64,
    pub(crate) exact: bool,
    pub(crate) holds_every_match: bool,
}

pub(crate) struct VectorLegRequest<'a> {
    pub(crate) clause: &'a VectorQuery,
    pub(crate) query: &'a [f32],
    pub(crate) k: usize,
    pub(crate) rescore_window: Option<usize>,
    pub(crate) matching: Option<&'a [&'a str]>,
    pub(crate) snapshots: &'a QuerySnapshots,
    pub(crate) stop: &'a SearchStop,
}

pub(crate) fn vector_leg(index: &IndexState, request: &VectorLegRequest<'_>) -> Result<VectorLeg> {
    let VectorLegRequest {
        clause,
        query,
        k,
        rescore_window,
        matching,
        snapshots,
        stop,
    } = *request;
    let Some(field) = index.vectors.field(&clause.field) else {
        return Ok(VectorLeg {
            hits: Vec::new(),
            matched: 0,
            exact: true,
            holds_every_match: true,
        });
    };
    let options = VectorSearchOptions {
        metric: clause.metric.unwrap_or(Metric::Cosine),
        min_similarity: clause.similarity.unwrap_or(f64::NEG_INFINITY),
        ef_search: clause.ef_search.map(|ef| ef as usize),
        oversample: clause.oversample,
        rescore_window,
    };
    let outcome = field.search(query, k, &options, matching, &snapshots.pin, stop)?;
    let returned = outcome.results.len() as u64;
    let mut hits = Vec::with_capacity(outcome.results.len());
    for hit in outcome.results {
        if snapshots.locate(index, &hit.doc_id)?.is_some() {
            hits.push(KeywordHit {
                id: hit.doc_id,
                score: hit.score,
                components: Some(ScoreComponents::default()),
            });
        }
    }
    Ok(VectorLeg {
        hits,
        matched: outcome.matched,
        exact: outcome.matched_exact,
        holds_every_match: outcome.matched_exact && returned == outcome.matched,
    })
}

fn filter_snapshots(snapshots: &QuerySnapshots, scope: &QueryScope) -> Vec<Arc<PartitionSnapshot>> {
    if !scope.lists_matches() {
        return Vec::new();
    }
    snapshots.partitions.clone()
}

pub(crate) fn within_filter<T>(
    snapshots: &QuerySnapshots,
    scope: &QueryScope,
    search: impl FnOnce(&Option<Vec<Cow<'_, str>>>) -> Result<T>,
) -> Result<Option<T>> {
    let snapshots = filter_snapshots(snapshots, scope);
    let matched = scope.matched_ids(&snapshots)?;
    if matched.as_ref().is_some_and(Vec::is_empty) {
        return Ok(None);
    }
    search(&matched).map(Some)
}

pub(crate) fn clause_with_vector(params: &QueryParams) -> Option<(&VectorQuery, &[f32])> {
    let clause = params.vector.as_ref()?;
    Some((clause, clause.value.as_deref()?))
}

pub(crate) fn id_slices<'a>(ids: &'a Option<Vec<Cow<'_, str>>>) -> Option<Vec<&'a str>> {
    ids.as_ref()
        .map(|ids| ids.iter().map(|id| id.as_ref()).collect())
}

pub(crate) fn require_usable_vector_options(clause: Option<&VectorQuery>) -> Result<()> {
    let Some(clause) = clause else {
        return Ok(());
    };
    VectorSearchOptions {
        ef_search: clause.ef_search.map(|ef| ef as usize),
        oversample: clause.oversample,
        ..VectorSearchOptions::default()
    }
    .validate(0)
}

pub(crate) fn vector_hits(run: &QueryRun<'_>, cursor_depth: usize) -> Result<RankedHits> {
    let (index, params, scope) = (run.index, run.params, run.scope);
    require_usable_vector_options(params.vector.as_ref())?;
    let Some((clause, query)) = clause_with_vector(params) else {
        return Ok(RankedHits::empty());
    };
    if index.vectors.field(&clause.field).is_none() {
        return Ok(RankedHits::empty());
    }
    let leg = within_filter(&run.snapshots, scope, |matched| {
        let matching = id_slices(matched);
        vector_leg(
            index,
            &VectorLegRequest {
                clause,
                query,
                k: vector_fetch_depth(run.limit, run.offset, cursor_depth)?,
                rescore_window: run
                    .confinement
                    .and_then(|confinement| confinement.rescore_window),
                matching: matching.as_deref(),
                snapshots: &run.snapshots,
                stop: scope.stop(),
            },
        )
    })?;
    let Some(leg) = leg else {
        return Ok(RankedHits::empty());
    };
    Ok(RankedHits {
        hits: leg.hits,
        total_matched: leg.matched,
        exact: leg.exact,
        ..RankedHits::empty()
    })
}
