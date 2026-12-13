mod aggregate;
pub mod cluster;
pub(super) mod constants;
mod native;
mod order;
mod output;
mod page;
mod prepare;
mod ranking;
mod size;
mod statistics;
mod types;

use std::collections::{BTreeMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Instant;

use super::constants::{DEFAULT_PAGE_SIZE, RESULT_WINDOW};
pub use super::cursor::query_binding::merged_binding;
use super::fusion::{fixed_hybrid_depth, require_within_hybrid_depth, resolve_fusion};
use super::vector::SearchPlan;
use super::{IndexState, QueryRun, QueryScope, RunShape, require_within_result_window, spread};
use crate::engine::index::guarded;
use crate::engine::index_lifecycle::ReadingIndex;
use crate::pattern::WorkMeter;
use crate::{ErrorCode, Narsil, NarsilError, Result, validate_index_name};
pub use constants::MAX_SEARCHES;
use constants::{MAX_ACTIVE, MAX_CANDIDATES};
pub use types::*;

#[derive(Default)]
pub(crate) struct IndexMetadata {
    identity: OnceLock<String>,
    spaces: Mutex<BTreeMap<String, String>>,
}

impl IndexMetadata {
    fn identity(&self) -> Result<String> {
        if let Some(value) = self.identity.get() {
            return Ok(value.clone());
        }
        let generated = crate::engine::ids::generate_id()?;
        Ok(self.identity.get_or_init(|| generated).clone())
    }
}

#[derive(Default)]
pub(crate) struct State(AtomicUsize);

struct Permit<'a>(&'a State);

impl Drop for Permit<'_> {
    fn drop(&mut self) {
        self.0.0.fetch_sub(1, Ordering::Release);
    }
}

fn invalid(message: &str) -> NarsilError {
    NarsilError::new(ErrorCode::CONFIG_INVALID, message)
}
fn incompatible(message: &str) -> NarsilError {
    NarsilError::new(ErrorCode::SEARCH_INVALID_MODE, message)
}
fn bad_field() -> NarsilError {
    NarsilError::new(
        ErrorCode::SEARCH_INVALID_FIELD,
        "The search compares incompatible or ambiguous fields",
    )
}
fn capacity() -> NarsilError {
    NarsilError::new(
        ErrorCode::SEARCH_WORK_CAP_EXCEEDED,
        "The search exceeds the request budget",
    )
}
fn moved() -> NarsilError {
    NarsilError::new(
        ErrorCode::MULTI_SEARCH_NOT_READY,
        "An index changed during the search",
    )
}
fn budget(work: usize) -> Result<()> {
    if work > MAX_CANDIDATES {
        return Err(capacity());
    }
    Ok(())
}

struct Control<'a> {
    engine: &'a Narsil,
    cancel: &'a AtomicBool,
}

impl Control<'_> {
    fn check(&self) -> Result<()> {
        self.engine.inner.guard_shutdown()?;
        if self.cancel.load(Ordering::Acquire) {
            return Err(NarsilError::new(
                ErrorCode::WORKER_BUSY,
                "The caller cancelled the search",
            ));
        }
        Ok(())
    }
}

pub fn validate_multi_request(request: &MultiQuery) -> Result<()> {
    if !(1..=MAX_SEARCHES).contains(&request.searches.len()) {
        return Err(invalid("Expected between one and 32 searches"));
    }
    for item in &request.searches {
        validate_index_name(&item.index)?;
    }
    size::input(request)?;
    if request.mode.unwrap_or_default() == MultiSearchMode::Independent {
        if request.merge.is_some()
            || request
                .searches
                .iter()
                .any(|t| t.field_map.is_some() || t.weight.is_some())
        {
            return Err(invalid(
                "Only merged searches accept merge, fieldMap and weight",
            ));
        }
        let mut work = 0usize;
        for item in &request.searches {
            let q = &item.query;
            for units in [
                q.limit.unwrap_or(DEFAULT_PAGE_SIZE),
                q.offset.unwrap_or_default(),
                q.hybrid.and_then(|h| h.depth).unwrap_or_default(),
                q.rerank.as_ref().and_then(|r| r.window).unwrap_or_default(),
            ] {
                work = work.saturating_add(units);
            }
            budget(work)?;
        }
    }
    Ok(())
}

impl Narsil {
    pub fn register_vector_space(&self, index: &str, field: &str, space: &str) -> Result<()> {
        if space.trim().is_empty() {
            return Err(invalid("A vector space requires a non-empty identifier"));
        }
        let state = self.inner.open_index(index)?;
        if !state.schema.vector_paths.contains(field) {
            return Err(bad_field());
        }
        guarded(&state.multi.spaces).insert(field.to_owned(), space.to_owned());
        Ok(())
    }

    pub fn multi_query(&self, request: &MultiQuery) -> Result<MultiResult> {
        self.multi_query_with_cancel(request, &AtomicBool::new(false))
    }

    pub fn multi_query_with_cancel(
        &self,
        request: &MultiQuery,
        cancel: &AtomicBool,
    ) -> Result<MultiResult> {
        let started = Instant::now();
        let control = Control {
            engine: self,
            cancel,
        };
        control.check()?;
        let state = &self.inner.multi;
        let active = state.0.fetch_add(1, Ordering::AcqRel);
        let _permit = Permit(state);
        if active >= MAX_ACTIVE {
            return Err(NarsilError::new(
                ErrorCode::TOO_MANY_REQUESTS,
                "Too many concurrent multi-search requests",
            ));
        }
        validate_multi_request(request)?;
        if request.mode.unwrap_or_default() == MultiSearchMode::Independent {
            let mut bytes = 0;
            let mut results = Vec::with_capacity(request.searches.len());
            for item in &request.searches {
                control.check()?;
                let q = &item.query;
                let result = self.query(&item.index, q);
                control.check()?;
                let result = match result {
                    Err(e)
                        if matches!(
                            e.code(),
                            ErrorCode::SEARCH_WORK_CAP_EXCEEDED
                                | ErrorCode::TOO_MANY_REQUESTS
                                | ErrorCode::SEARCH_TOTAL_OVERFLOW
                                | ErrorCode::SEARCH_RESPONSE_TOO_LARGE
                        ) =>
                    {
                        return Err(e);
                    }
                    other => other,
                };
                let entry = IndependentEntry {
                    index: item.index.clone(),
                    result,
                };
                size::entry(&entry, &mut bytes)?;
                results.push(entry);
            }
            return Ok(MultiResult::Independent(results));
        }
        let mut scoped = request.clone();
        let mut result = spread::counted(|| merged(&control, &mut scoped, request.merge.as_ref()))?;
        control.check()?;
        size::response(&result)?;
        result.elapsed = started.elapsed();
        output::observe(self, &scoped, &result);
        Ok(MultiResult::Merged(result))
    }
}

#[derive(Clone, Copy)]
struct Window {
    offset: usize,
    limit: usize,
    reach: usize,
    depth: Option<usize>,
    hybrid: bool,
    positional: bool,
    needed: usize,
    fusion_depth: usize,
    pageable: bool,
}

fn merged(
    control: &Control<'_>,
    scoped: &mut MultiQuery,
    options: Option<&MergeOptions>,
) -> Result<MergedResult> {
    let empty = MergeOptions::default();
    let merge = options.unwrap_or(&empty);
    let offset = merge.offset.unwrap_or_default();
    let limit = merge.limit.unwrap_or(DEFAULT_PAGE_SIZE);
    require_within_result_window(limit, offset)?;
    let targets = prepare::prepare(control, scoped, merge)?;
    let ids = targets
        .iter()
        .map(|t| t.index.multi.identity())
        .collect::<Result<Vec<_>>>()?;
    let (window, cursor, rerank) = plan(scoped, merge, &targets, &ids)?;
    let reads = targets
        .iter()
        .map(|t| ReadingIndex::enter(&control.engine.inner, t.index.clone()).map_err(|_| moved()))
        .collect::<Result<Vec<_>>>()?;
    let limits = &control.engine.inner.search_limits;
    let meter = Arc::new(WorkMeter::within(limits));
    let scopes = targets
        .iter()
        .map(|t| {
            QueryScope::new(&t.index, t.params.filters.as_ref(), limits).map(|s| {
                let scope = s.sharing(meter.clone());
                if merge.ranking != Some(Ranking::Rank) && merge.sort.is_none() {
                    scope.common_fields(&t.fields)
                } else {
                    scope
                }
            })
        })
        .collect::<Result<Vec<_>>>()?;
    let mut runs = Vec::new();
    for (t, scope) in targets.iter().zip(&scopes) {
        control.check()?;
        let params = &t.params;
        let shape = RunShape {
            requested: params,
            limit: window.needed.saturating_sub(1).min(RESULT_WINDOW),
            offset: 0,
            signature: super::sort_signature_of(params.sort.as_deref())?,
            confinement: None,
        };
        let run = QueryRun::new(&t.index, params, scope, shape)?;
        if t.plan != SearchPlan::Vector {
            super::require_usable_phrases(
                &run.snapshots.layout.analyser,
                params.term.as_deref(),
                t.index.track_positions,
            )?;
        }
        runs.push(run);
    }
    let stats = statistics::collect(control, &targets, &runs, merge)?;
    for (run, confined) in runs.iter_mut().zip(&stats) {
        run.confinement = confined.as_ref();
    }
    let context = Context {
        remote: None,
        control,
        targets: &targets,
        runs: &[],
        merge,
        window,
    };
    let reading = Context {
        runs: &runs,
        ..context
    };
    let ranked = ranking::rank(&reading, cursor, rerank)?;
    drop(runs);
    drop(reads);
    let result = ranked.finish(&context)?;
    for t in &targets {
        if t.index.is_retired()
            || !control
                .engine
                .inner
                .open_index_named(&t.index.name)
                .is_some_and(|s| Arc::ptr_eq(&s, &t.index))
        {
            return Err(moved());
        }
    }
    Ok(result)
}

fn plan(
    scoped: &MultiQuery,
    merge: &MergeOptions,
    targets: &[prepare::Target],
    ids: &[String],
) -> Result<(Window, page::Cursor, Option<output::Reranker>)> {
    let offset = merge.offset.unwrap_or_default();
    let limit = merge.limit.unwrap_or(DEFAULT_PAGE_SIZE);
    require_within_result_window(limit, offset)?;
    if ids.iter().collect::<HashSet<_>>().len() != ids.len() {
        return Err(invalid("A merged search requires distinct indexes"));
    }
    let vectors = targets.iter().any(|t| t.plan != SearchPlan::Text);
    let hybrid = vectors && targets.iter().any(|t| t.plan != SearchPlan::Vector);
    if merge.hybrid.is_some() && !hybrid {
        return Err(incompatible("Fusion needs keyword and vector rankings"));
    }
    if merge.sort.is_some() && (merge.ranking.is_some() || hybrid || merge.rerank.is_some()) {
        return Err(incompatible(
            "A field sort cannot include fusion, ranking or reranking",
        ));
    }
    resolve_fusion(merge.hybrid.as_ref())?;
    let cursor = page::Cursor::read(merge, merged_binding(scoped, ids)?, ids.len())?;
    let positional = vectors || merge.ranking == Some(Ranking::Rank) || merge.rerank.is_some();
    if positional {
        require_within_result_window(limit, cursor.depth.saturating_add(offset))?;
    }
    let depth = fixed_hybrid_depth(merge.hybrid.as_ref())?;
    if let Some(d) = depth {
        require_within_hybrid_depth(cursor.depth, offset, d)?;
    }
    let pageable = !hybrid || depth.is_some() || merge.rerank.is_some();
    if !pageable && merge.search_after.is_some() {
        return Err(page::bad_cursor());
    }
    let rerank = output::reranker(targets, merge, depth)?;
    let depths = native::depths(
        merge,
        cursor.depth,
        positional,
        hybrid,
        rerank.as_ref().map_or(0, |r| r.window),
    )?;
    let needed = depths.needed as usize;
    let legs = targets
        .iter()
        .map(|t| if t.plan == SearchPlan::Hybrid { 2 } else { 1 })
        .sum::<usize>();
    budget(needed.saturating_mul(legs))?;
    let window = Window {
        offset,
        limit,
        depth,
        reach: depths.counted as usize,
        hybrid,
        positional,
        needed,
        fusion_depth: depths.fusion as usize,
        pageable,
    };
    Ok((window, cursor, rerank))
}

struct Context<'a> {
    remote: Option<&'a [cluster::RemoteDocuments]>,
    control: &'a Control<'a>,
    targets: &'a [prepare::Target],
    runs: &'a [QueryRun<'a>],
    merge: &'a MergeOptions,
    window: Window,
}
