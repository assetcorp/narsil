use super::super::{
    Context, Control, MergeOptions, MergedResult, MultiQuery, QueryRun, QueryScope, RESULT_WINDOW,
    RunShape, SearchPlan, Window, budget, invalid, output, page, plan, prepare, ranking, size,
    statistics,
};
use super::{ClusterIndex, MultiRow, QueryEmbeddings, RemoteDocuments};
use crate::engine::query::{
    constants::HYBRID_RESCORE_WINDOW, sort_signature_of, vector::RankedHits,
};
use crate::ordering::OwnedSortValue;
use crate::search::{components::ScoreComponents, keyword::KeywordHit, rankings::merge_rankings};
use crate::{FacetResult, Map, Narsil, QueryParams, Result, Value};
use std::sync::Arc;
use std::sync::atomic::AtomicBool;

pub struct ClusterPlan {
    engine: Arc<Narsil>,
    targets: Vec<prepare::Target>,
    window: Window,
    cursor: page::Cursor,
    rerank: Option<output::Reranker>,
    merge: MergeOptions,
}

pub struct RemoteRanking {
    pub target: usize,
    pub vector: bool,
    pub parts: Vec<Vec<MultiRow>>,
    pub group_hits: Vec<MultiRow>,
    pub ranks: Vec<u64>,
    pub counts: Vec<u64>,
    pub exact: bool,
    pub facets: Vec<(String, FacetResult)>,
}

pub struct SelectedPage {
    plan: ClusterPlan,
    result: MergedResult,
    rows: Vec<ranking::Row>,
}

pub(super) fn components(remote: &RemoteDocuments, id: &str) -> Option<ScoreComponents> {
    remote.components.get(id).map(|c| ScoreComponents {
        term_frequencies: c.term_frequencies.clone(),
        field_lengths: c.field_lengths.clone(),
        idf: c.idf.clone(),
    })
}

impl SelectedPage {
    pub fn ids(&self, target: usize) -> impl Iterator<Item = &str> {
        self.rows
            .iter()
            .filter(move |row| row.target == target)
            .map(|row| row.hit.id.as_str())
    }

    pub fn finish(
        mut self,
        remote: Vec<RemoteDocuments>,
        cancel: &AtomicBool,
    ) -> Result<MergedResult> {
        let plan = &self.plan;
        if remote.len() != plan.targets.len() {
            return Err(invalid("Invalid document sets"));
        }
        self.result.hits = plan.with_runs(cancel, |control, runs| {
            let ctx = Context {
                control,
                targets: &plan.targets,
                runs,
                merge: &plan.merge,
                remote: Some(&remote),
                window: Window { ..plan.window },
            };
            self.rows
                .iter_mut()
                .map(|row| {
                    if !row.pinned {
                        row.hit.components = components(&remote[row.target], &row.hit.id);
                    }
                    output::hit(&ctx, row)
                })
                .collect::<Result<Vec<_>>>()
        })?;
        size::response(&self.result)?;
        Ok(self.result)
    }
}

pub fn validate_multi_entry(entry: &crate::IndependentEntry, used: &mut usize) -> Result<()> {
    if *used > super::super::constants::MAX_RESPONSE_BYTES {
        return Err(super::super::capacity());
    }
    size::entry(entry, used)
}

impl ClusterPlan {
    pub fn new(
        engine: Arc<Narsil>,
        indices: &[ClusterIndex],
        cache: &QueryEmbeddings,
        mut request: MultiQuery,
        ids: &[String],
        cancel: &AtomicBool,
    ) -> Result<Self> {
        let control = Control {
            engine: &engine,
            cancel,
        };
        let merge = request.merge.clone().unwrap_or_default();
        let targets = prepare::prepare(&control, &mut request, &merge, Some(indices), cache)?;
        if targets.len() != ids.len() || targets.is_empty() {
            return Err(invalid("Missing index identity"));
        }
        let (window, cursor, rerank) = plan(&request, &merge, &targets, ids)?;
        let plan = Self {
            engine,
            targets,
            window,
            cursor,
            rerank,
            merge,
        };
        plan.with_runs(cancel, |control, runs| {
            statistics::collect(control, &plan.targets, runs, &plan.merge)?;
            Ok(())
        })?;
        Ok(plan)
    }

    fn with_runs<T>(
        &self,
        cancel: &AtomicBool,
        apply: impl FnOnce(&Control<'_>, &[QueryRun<'_>]) -> Result<T>,
    ) -> Result<T> {
        let control = Control {
            engine: &self.engine,
            cancel,
        };
        let limits = &self.engine.inner.search_limits;
        let scopes = self
            .targets
            .iter()
            .map(|t| QueryScope::new(&t.index, t.params.filters.as_ref(), limits))
            .collect::<Result<Vec<_>>>()?;
        let mut runs = Vec::new();
        for (t, scope) in self.targets.iter().zip(&scopes) {
            control.check()?;
            let params = &t.params;
            let shape = RunShape {
                requested: params,
                limit: self.window.needed.min(RESULT_WINDOW),
                offset: 0,
                signature: sort_signature_of(params.sort.as_deref())?,
                confinement: None,
            };
            runs.push(QueryRun::new(&t.index, params, scope, shape)?);
        }
        apply(&control, &runs)
    }

    pub fn params(&self, i: usize) -> QueryParams {
        let mut query = self.targets[i].params.clone();
        if self.window.hybrid && self.targets[i].plan == SearchPlan::Vector {
            query.facets = None;
            query.group = None;
        }
        query.limit = Some(self.window.needed.min(RESULT_WINDOW));
        query.offset = Some(0);
        if let Some(facets) = &mut query.facets {
            for ((_, local), (_, common)) in
                facets.iter_mut().zip(self.merge.facets.iter().flatten())
            {
                local.limit = common.limit;
            }
        }
        query
    }

    pub fn fetch_vectors(&self, i: usize) -> bool {
        let target = &self.targets[i];
        self.merge
            .group
            .as_ref()
            .is_some_and(|group| group.reduce.is_some())
            || crate::engine::query::resolve_projection(
                target.params.document.as_ref(),
                &target.index,
            )
            .returns_any_vector()
    }

    pub fn work_limit(&self) -> u64 {
        self.engine.inner.search_limits.work_cap as u64
    }

    pub fn rescore_window(&self) -> Option<usize> {
        self.window.depth.map(|_| HYBRID_RESCORE_WINDOW)
    }

    pub fn legs(&self, i: usize) -> &'static [bool] {
        match self.targets[i].plan {
            SearchPlan::Hybrid => &[false, true],
            SearchPlan::Text => &[false],
            SearchPlan::Vector => &[true],
        }
    }

    pub fn after(&self, i: usize) -> Option<Value> {
        if self.window.positional {
            return None;
        }
        let a = self.cursor.anchor.as_ref()?;
        let mut anchor = Map::new();
        anchor.insert("docId", Value::String(a.id.clone()));
        anchor.insert(
            "includeEqual",
            Value::Bool(self.targets[i].index.name > self.targets[a.target].index.name),
        );
        if let Some(key) = &a.key {
            anchor.insert(
                "sortValues",
                Value::Array(
                    key.iter()
                        .cloned()
                        .map(OwnedSortValue::cursor_value)
                        .collect(),
                ),
            );
        } else {
            anchor.insert("score", Value::from(a.score?));
        }
        Some(Value::Object(anchor))
    }

    pub fn select(
        mut self,
        remote: &mut [RemoteDocuments],
        rankings: Vec<RemoteRanking>,
        partitions: usize,
        stale: bool,
        cancel: &AtomicBool,
    ) -> Result<SelectedPage> {
        if remote.len() != self.targets.len() {
            return Err(invalid("Invalid document sets"));
        }
        let mut lists = Vec::new();
        let mut members = Vec::new();
        let mut work = 0usize;
        for ranking in rankings {
            let i = ranking.target;
            let documents = remote.get_mut(i).ok_or_else(|| invalid("Invalid target"))?;
            work = work.saturating_add(ranking.group_hits.len());
            budget(work)?;
            for hit in &ranking.group_hits {
                if let Some(key) = &hit.sort_values {
                    documents.sort_values.insert(hit.id.clone(), key.clone());
                }
            }
            if !ranking.group_hits.is_empty() && (!ranking.vector || !self.window.hybrid) {
                members.push(super::groups::GroupMembers {
                    target: i,
                    hits: ranking.group_hits,
                    ranks: ranking.ranks,
                });
            }
            let mut list = RankedHits::empty();
            list.total_matched = super::super::native::totals(&ranking.counts, 1)?[0];
            list.exact = ranking.exact;
            list.facets = Some(ranking.facets);
            let mut parts = Vec::new();
            for part in ranking.parts {
                work = work.saturating_add(part.len());
                budget(work)?;
                let hits = part
                    .into_iter()
                    .map(|row| {
                        if let Some(values) = row.sort_values {
                            documents.sort_values.insert(row.id.clone(), values);
                        }
                        KeywordHit {
                            id: row.id,
                            score: row.score,
                            components: None,
                        }
                    })
                    .collect::<Vec<_>>();
                parts.push(hits);
            }
            list.hits = if self.merge.sort.is_some() {
                parts.into_iter().flatten().collect()
            } else {
                merge_rankings(parts, None)?
            };
            lists.push((i, ranking.vector, list));
        }
        let cursor = std::mem::replace(
            &mut self.cursor,
            page::Cursor {
                depth: 0,
                binding: String::new(),
                anchor: None,
            },
        );
        let rerank = self.rerank.take();
        let (mut result, rows) = self.with_runs(cancel, |control, runs| {
            let ctx = Context {
                control,
                targets: &self.targets,
                runs,
                merge: &self.merge,
                remote: Some(remote),
                window: Window { ..self.window },
            };
            let groups = super::groups::reduce(&ctx, remote, members)?;
            let (mut result, rows) = ranking::select(&ctx, cursor, rerank, lists)?;
            result.groups = groups;
            Ok((result, rows))
        })?;
        result.coverage.total_partitions = partitions;
        result.coverage.queried_partitions = partitions;
        result.analysis_stale = stale;
        Ok(SelectedPage {
            plan: self,
            result,
            rows,
        })
    }
}
