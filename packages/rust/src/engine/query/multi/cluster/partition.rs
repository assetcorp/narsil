use crate::engine::query::{
    self, IndexState, PartitionQuery, QueryRun, QueryScope, RunShape,
    documents::QuerySnapshots,
    fulltext::{TextSearch, analyse_text, partition_terms},
    gather::text_ranked,
    multi::{budget, invalid, moved, order::append_keys},
    partition_stats::PartitionStatistics,
    projection::project_document,
    public_components, resolve_projection,
    sort_keys::SortPlan,
    vector::{SearchPlan, vector_hits},
};
use crate::ordering::{KeyBatch, OwnedSortValue};
use crate::pattern::{SearchLimits, WorkMeter};
use crate::search::{
    keyword::KeywordHit,
    rankings::{id_ranks, score_order},
    stats::partition_frequency,
};
use crate::{
    DocumentProjection, FacetResult, Map, Narsil, QueryParams, Result, ScoreComponents, SearchMode,
    Value,
};
use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

pub struct MultiPartition {
    index: Arc<IndexState>,
    snapshots: QuerySnapshots,
    partition: usize,
    limits: SearchLimits,
    plan: SearchPlan,
    field_map: BTreeMap<String, String>,
    components: HashMap<String, ScoreComponents>,
    rankings: HashMap<bool, Vec<(String, f64)>>,
}

pub struct PartitionRanking {
    pub rows: Vec<MultiRow>,
    pub groups: Option<Vec<super::PartitionGroup>>,
    pub count: u64,
    pub exact: bool,
    pub facets: Option<Vec<(String, FacetResult)>>,
    pub work_used: u64,
}

#[derive(Clone)]
pub struct MultiRow {
    pub id: String,
    pub score: f64,
    pub sort_values: Option<Vec<Value>>,
}

pub struct MultiAnchor {
    pub row: MultiRow,
    pub include_equal: bool,
}

pub fn merged_totals(parts: &[u64], width: usize) -> Result<Vec<u64>> {
    if width == 0 || width > parts.len() || !parts.len().is_multiple_of(width) {
        return Err(invalid("Invalid statistics dimensions"));
    }
    budget(width)?;
    super::super::native::totals(parts, width)
}

impl MultiPartition {
    pub fn capture(
        engine: &Narsil,
        name: &str,
        partition: u32,
        params: &QueryParams,
        field_map: BTreeMap<String, String>,
    ) -> Result<Self> {
        let limits = engine.inner.search_limits.clone();
        let index = engine.inner.open_index(name)?;
        query::require_usable_query_fields(&index, params)?;
        query::require_sortable_fields(&index, params.sort.as_deref())?;
        let plan = query::plan_search(params)?;
        query::require_vector_searchable(&index, params, plan)?;
        QueryScope::new(&index, params.filters.as_ref(), &limits)?;
        let confinement = PartitionQuery {
            partition_ids: vec![partition],
            ..Default::default()
        };
        let snapshots = QuerySnapshots::confined(&index, Some(&confinement))?;
        let partition = partition as usize;
        if partition >= snapshots.partitions.len() {
            return Err(moved());
        }
        query::require_usable_phrases(
            &snapshots.layout.analyser,
            params.term.as_deref(),
            index.track_positions,
        )?;
        Ok(Self {
            index,
            snapshots,
            partition,
            limits,
            plan,
            field_map,
            components: HashMap::new(),
            rankings: HashMap::new(),
        })
    }

    pub fn stale(&self) -> bool {
        self.index.analysis_stale()
    }

    pub fn frequencies(&self, tokens: &[String]) -> Result<BTreeMap<String, u64>> {
        budget(tokens.len())?;
        let part = &self.snapshots.partitions[self.partition];
        tokens
            .iter()
            .map(|token| Ok((token.clone(), partition_frequency(part, token)?)))
            .collect()
    }

    pub fn statistics(&self, params: &QueryParams) -> Result<PartitionStatistics> {
        let part = &self.snapshots.partitions[self.partition];
        let mut stats = PartitionStatistics {
            total_documents: part.stats.documents,
            total_field_lengths: part
                .stats
                .field_totals
                .iter()
                .map(|(field, n)| (field.clone(), *n as u64))
                .collect(),
            ..Default::default()
        };
        if let Some(text) = analyse_text(&self.index, &self.snapshots.layout, params)? {
            let search = TextSearch {
                params,
                text: &text,
                bm25: &Default::default(),
                global: None,
                collect: false,
                without_hits: false,
            };
            let mut tokens = partition_terms(part, &search)?;
            tokens.extend(text.tokens);
            budget(tokens.len())?;
            for token in tokens {
                stats
                    .doc_frequencies
                    .insert(token.clone(), partition_frequency(part, &token)?);
            }
        }
        Ok(stats)
    }

    pub fn search(
        &mut self,
        mut params: QueryParams,
        confinement: &PartitionQuery,
        after: Option<MultiAnchor>,
        work_limit: u64,
    ) -> Result<PartitionRanking> {
        let vector = params.mode == Some(SearchMode::Vector);
        if matches!(
            (self.plan, vector),
            (SearchPlan::Text, true) | (SearchPlan::Vector, false)
        ) {
            return Err(invalid("The ranking differs from the partition request"));
        }
        let limit = params.limit.unwrap_or_default();
        budget(limit)?;
        let before_lookahead = limit.saturating_sub(1);
        params.limit = Some(before_lookahead);
        if after.is_some() {
            params.search_after = Some(String::new())
        }
        params.include_score_components = Some(!vector);
        let mut limits = self.limits.clone();
        limits.work_cap = limits
            .work_cap
            .min(i64::try_from(work_limit).unwrap_or(i64::MAX));
        let meter = Arc::new(WorkMeter::within(&limits));
        let scope = QueryScope::new(&self.index, params.filters.as_ref(), &limits)?
            .sharing(meter.clone())
            .common_fields(&self.field_map)
            .confined_to_partitions(true);
        let shape = RunShape {
            requested: &params,
            limit: before_lookahead,
            offset: 0,
            signature: query::sort_signature_of(params.sort.as_deref())?,
            confinement: Some(confinement),
        };
        let mut run = QueryRun::new(&self.index, &params, &scope, shape)?;
        std::mem::swap(&mut run.snapshots, &mut self.snapshots);
        let ranked = if vector {
            vector_hits(&run, 0)
        } else {
            text_ranked(&run, &params)
        };
        let result = ranked.and_then(|ranking| {
            budget(ranking.hits.len())?;
            let mut hits = ranking.hits;
            if params.group.is_some() {
                self.rankings.insert(
                    vector,
                    hits.iter().map(|hit| (hit.id.clone(), hit.score)).collect(),
                );
            }
            let sort = params.sort.as_deref().map(SortPlan::of);
            let sorted = if let Some(plan) = &sort {
                let mut batch = KeyBatch::new(plan.width());
                append_keys(
                    &run,
                    plan,
                    hits.iter().map(|hit| hit.id.as_str()),
                    &mut batch,
                )?;
                let positions = batch.select(plan.descending(), &id_ranks(&hits))?;
                if positions.len() != hits.len() {
                    return Err(moved());
                }
                Some((batch, positions))
            } else {
                None
            };
            let mut rows = Vec::new();
            let mut grouped = Vec::new();
            for at in 0..hits.len() {
                if params.group.is_none() && rows.len() >= limit {
                    break;
                }
                let position = sorted.as_ref().map_or(at, |(_, positions)| positions[at]);
                let hit = hits.get_mut(position).ok_or_else(moved)?;
                let key = sorted.as_ref().map(|(batch, _)| batch.key(position));
                let keep = rows.len() < limit
                    && after_anchor(hit, key.as_deref(), sort.as_ref(), after.as_ref())?;
                if params.group.is_none() && !keep {
                    continue;
                }
                if !vector {
                    self.components.insert(
                        hit.id.clone(),
                        public_components(hit.components.take().unwrap_or_default()),
                    );
                }
                let row = MultiRow {
                    id: std::mem::take(&mut hit.id),
                    score: hit.score,
                    sort_values: key
                        .map(|k| k.into_iter().map(OwnedSortValue::cursor_value).collect()),
                };
                if params.group.is_some() {
                    grouped.push(row.clone());
                }
                if keep {
                    rows.push(row);
                }
            }
            let groups = params
                .group
                .as_ref()
                .map(|config| super::groups::partition(&run, config, grouped))
                .transpose()?;
            Ok(PartitionRanking {
                rows,
                groups,
                count: ranking.total_matched,
                exact: ranking.exact,
                facets: ranking.facets,
                work_used: meter.spent() as u64,
            })
        });
        std::mem::swap(&mut run.snapshots, &mut self.snapshots);
        result
    }

    pub fn preceding(&self, vector: bool, id: &str, score: f64) -> Result<usize> {
        let ranking = self
            .rankings
            .get(&vector)
            .ok_or_else(|| invalid("Missing partition ranking"))?;
        Ok(ranking.partition_point(|(other, s)| {
            score_order(*s, score)
                .then_with(|| other.as_str().cmp(id))
                .is_lt()
        }))
    }

    pub fn fetch(
        &self,
        id: &str,
        fields: Option<Vec<String>>,
        vectors: bool,
    ) -> Result<Option<Map>> {
        let projection = resolve_projection(
            Some(&DocumentProjection::Fields {
                include: fields,
                exclude: None,
                vectors: Some(vectors),
            }),
            &self.index,
        );
        Ok(self
            .snapshots
            .document(&self.index, id, None, &projection)?
            .map(|doc| project_document(&doc, &projection.shape)))
    }

    pub fn components(&self, id: &str) -> Option<&ScoreComponents> {
        self.components.get(id)
    }
}

fn after_anchor(
    hit: &KeywordHit,
    key: Option<&[OwnedSortValue]>,
    sort: Option<&SortPlan<'_>>,
    after: Option<&MultiAnchor>,
) -> Result<bool> {
    let Some(anchor) = after else { return Ok(true) };
    let comparison = match (key, sort, &anchor.row.sort_values) {
        (Some(key), Some(plan), Some(values)) if values.len() == plan.width() => {
            let values = values
                .iter()
                .map(OwnedSortValue::of_cursor)
                .collect::<Vec<_>>();
            plan.compare(key, &values)?
        }
        (None, None, None) => score_order(hit.score, anchor.row.score),
        _ => return Err(invalid("The anchor differs from the partition sort")),
    }
    .then_with(|| hit.id.cmp(&anchor.row.id));
    Ok(comparison.is_gt() || comparison.is_eq() && anchor.include_equal)
}
