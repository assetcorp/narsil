use std::time::{Duration, Instant};

use super::confined::PartitionQuery;
use super::constants::{MAX_PREFIX_LENGTH, MAX_TOLERANCE, PREFLIGHT_VECTOR_DEPTH};
use super::embedded::resolve_vector_text;
use super::gather::{QueryRun, RunShape, search_text};
use super::hybrid::hybrid_hits;
use super::params::{QueryParams, TermMatch};
use super::partition_stats::{PartitionStatistics, StatsExpansion, collect_partition_stats};
use super::phrases::require_usable_phrases;
use super::require_integer_up_to;
use super::scope::QueryScope;
use super::validate::{require_sortable_fields, require_usable_query_fields};
use super::vector::{SearchPlan, plan_search, require_vector_searchable, vector_hits};
use crate::engine::Narsil;
use crate::engine::index::IndexState;
use crate::error::Result;
use crate::pattern::SearchLimits;

#[derive(Debug, Clone, PartialEq)]
pub struct PreflightResult {
    pub count: u64,
    pub count_exact: bool,
    pub elapsed: Duration,
    pub analysis_stale: bool,
}

fn counting_params(params: &QueryParams) -> QueryParams {
    QueryParams {
        limit: Some(0),
        offset: None,
        sort: None,
        group: None,
        pinned: None,
        search_after: None,
        highlight: None,
        facets: None,
        rerank: None,
        include_scores: None,
        include_score_components: None,
        document: None,
        ..params.clone()
    }
}

fn counts_without_scores(params: &QueryParams) -> bool {
    params.min_score.is_none()
        && params
            .term_match
            .is_none_or(|policy| policy == TermMatch::Any)
}

fn text_count(run: &QueryRun<'_>, counting: &QueryParams) -> Result<u64> {
    if !counts_without_scores(counting) {
        return Ok(search_text(run, counting, false, false)?.total_matched);
    }
    let walked = search_text(run, counting, true, true)?;
    Ok(walked
        .matched
        .iter()
        .flatten()
        .flatten()
        .flatten()
        .map(|word| u64::from(word.count_ones()))
        .sum())
}

fn preflight_count(
    index: &IndexState,
    params: &QueryParams,
    resolved: &QueryParams,
    limits: &SearchLimits,
    started: Instant,
    confinement: Option<&PartitionQuery>,
) -> Result<PreflightResult> {
    let counting = counting_params(resolved);
    let plan = plan_search(&counting)?;
    require_integer_up_to("tolerance", resolved.tolerance, MAX_TOLERANCE)?;
    require_integer_up_to("prefixLength", resolved.prefix_length, MAX_PREFIX_LENGTH)?;
    require_sortable_fields(index, resolved.sort.as_deref())?;
    let scope = QueryScope::new(index, resolved.filters.as_ref(), limits)?
        .confined_to_partitions(confinement.is_some());
    require_usable_query_fields(index, resolved)?;
    require_vector_searchable(index, resolved, plan)?;
    let shape = RunShape {
        requested: params,
        limit: PREFLIGHT_VECTOR_DEPTH,
        offset: 0,
        signature: None,
        confinement,
    };
    let run = QueryRun::new(index, resolved, &scope, shape)?;
    if plan != SearchPlan::Vector {
        require_usable_phrases(
            &run.snapshots.layout.analyser,
            resolved.term.as_deref(),
            index.track_positions,
        )?;
    }
    let (count, count_exact) = match plan {
        SearchPlan::Vector => {
            let found = vector_hits(&run, 0)?;
            (found.total_matched, found.exact)
        }
        SearchPlan::Hybrid => {
            let found = hybrid_hits(&run, 0)?;
            (found.total_matched, found.exact)
        }
        SearchPlan::Text => (text_count(&run, &counting)?, true),
    };
    Ok(PreflightResult {
        count,
        count_exact,
        elapsed: started.elapsed(),
        analysis_stale: index.analysis_stale(),
    })
}

impl Narsil {
    pub fn preflight(&self, index: &str, params: &QueryParams) -> Result<PreflightResult> {
        let started = Instant::now();
        self.inner.read_index_prepared(
            index,
            None,
            |current, earlier| resolve_vector_text(current, params, earlier),
            |current, embedded| {
                preflight_count(
                    current,
                    params,
                    &embedded.params,
                    &self.inner.search_limits,
                    started,
                    None,
                )
            },
        )
    }

    #[doc(hidden)]
    pub fn preflight_partitions(
        &self,
        index: &str,
        params: &QueryParams,
        confinement: &PartitionQuery,
    ) -> Result<PreflightResult> {
        let started = Instant::now();
        self.inner.read_index_prepared(
            index,
            None,
            |current, earlier| {
                confinement.require_index(current)?;
                resolve_vector_text(current, params, earlier)
            },
            |current, embedded| {
                preflight_count(
                    current,
                    params,
                    &embedded.params,
                    &self.inner.search_limits,
                    started,
                    Some(confinement),
                )
            },
        )
    }

    #[doc(hidden)]
    pub fn query_stats_partitions(
        &self,
        index: &str,
        confinement: &PartitionQuery,
        terms: &[String],
        expansion: Option<&StatsExpansion>,
        tokens: &[String],
    ) -> Result<PartitionStatistics> {
        self.inner.read_index(index, |current| {
            collect_partition_stats(current, confinement, terms, expansion, tokens)
        })
    }
}
