use super::super::{
    Context, QueryRun, Ranking, aggregate, budget, invalid, moved, native,
    ranking::{self, Row},
};
use super::{MultiRow, RemoteDocuments, RemoteRanking};
use crate::engine::query::{
    constants::DEFAULT_RANK_CONSTANT,
    grouping::{group_values, hits_kept_per_group},
    resolve_projection,
};
use crate::engine::vectors::paths::value_at;
use crate::search::{
    keyword::KeywordHit,
    rankings::{RankedEntry, merge_rankings, score_order},
};
use crate::{GroupConfig, IndexedGroup, Map, Result, Value};
use std::collections::HashMap;

impl RankedEntry for &MultiRow {
    fn ranking_score(&self) -> f64 {
        self.score
    }

    fn ranking_id(&self) -> &str {
        &self.id
    }
}

impl RemoteRanking {
    pub fn known_group_ranks(&self, limit: usize) -> Result<Vec<u64>> {
        budget(self.parts.iter().map(Vec::len).sum())?;
        let pieces: Vec<Vec<&MultiRow>> = self
            .parts
            .iter()
            .map(|rows| rows.iter().collect())
            .collect();
        let known: HashMap<_, _> = merge_rankings(pieces, Some(limit))?
            .into_iter()
            .enumerate()
            .map(|(i, hit)| (&hit.id, (i + 1) as u64))
            .collect();
        Ok(self
            .group_hits
            .iter()
            .map(|row| known.get(&row.id).copied().unwrap_or_default())
            .collect())
    }
}

pub struct PartitionGroup {
    pub values: Map,
    pub rows: Vec<MultiRow>,
}

pub(super) fn partition(
    run: &QueryRun<'_>,
    config: &GroupConfig,
    rows: Vec<MultiRow>,
) -> Result<Vec<PartitionGroup>> {
    if rows.is_empty() || config.limit == Some(0) {
        return Ok(Vec::new());
    }
    budget(rows.len().saturating_mul(config.fields.len().max(1)))?;
    let projection = resolve_projection(None, run.index);
    let mut columns = vec![Vec::with_capacity(rows.len()); config.fields.len()];
    for row in &rows {
        let doc = run
            .document(&row.id, None, &projection)?
            .ok_or_else(moved)?;
        for (field, column) in config.fields.iter().zip(&mut columns) {
            column.push(value_at(&doc, field).cloned().unwrap_or(Value::Null));
        }
    }
    let keys = if columns.is_empty() {
        vec![0; rows.len()]
    } else {
        group_values(&columns, rows.len())?.keys
    };
    let mut groups = Vec::<PartitionGroup>::new();
    let mut slots = vec![None; rows.len()];
    let max = hits_kept_per_group(config.max_per_group);
    for (at, (key, row)) in keys.into_iter().zip(rows).enumerate() {
        let group = &mut slots[key as usize];
        if group.is_none() {
            if config.limit.is_some_and(|n| groups.len() >= n) {
                continue;
            }
            let values = config
                .fields
                .iter()
                .zip(&columns)
                .map(|(field, values)| (field.clone(), values[at].clone()))
                .collect();
            *group = Some(groups.len());
            groups.push(PartitionGroup {
                values,
                rows: Vec::new(),
            });
        }
        let entries = &mut groups[group.ok_or_else(moved)?].rows;
        if entries.len() < max {
            entries.push(row);
        }
    }
    Ok(groups)
}

pub(super) struct GroupMembers {
    pub target: usize,
    pub hits: Vec<MultiRow>,
    pub ranks: Vec<u64>,
}

pub(super) fn reduce(
    ctx: &Context<'_>,
    remote: &[RemoteDocuments],
    sources: Vec<GroupMembers>,
) -> Result<Option<Vec<IndexedGroup>>> {
    if ctx.merge.group.is_none() {
        return Ok(None);
    }
    let ids = native::identities(sources.iter().flat_map(|source| {
        source.hits.iter().map(|hit| {
            (
                hit.id.as_str(),
                ctx.targets[source.target].index.name.as_str(),
            )
        })
    }))?;
    let mut ids = ids.into_iter();
    let mut lists = Vec::new();
    for source in sources {
        let i = source.target;
        let weights = if ctx.merge.ranking == Some(Ranking::Rank) {
            if source.ranks.len() != source.hits.len() {
                return Err(invalid("Missing group ranks"));
            }
            Some(native::sparse_weights(
                ctx.targets[i].weight,
                ctx.merge.k.unwrap_or(DEFAULT_RANK_CONSTANT as u32),
                &source.ranks,
            )?)
        } else {
            None
        };
        let mut rows = Vec::new();
        for (at, hit) in source.hits.into_iter().enumerate() {
            let score = weights.as_ref().map_or(hit.score, |values| values[at]);
            let id = ids.next().ok_or_else(moved)?;
            let components = super::plan::components(&remote[i], &hit.id);
            rows.push(Row {
                target: i,
                hit: KeywordHit {
                    id: hit.id,
                    score,
                    components,
                },
                token: format!("{id:08x}"),
                key: None,
                pinned: false,
            });
        }
        rows.sort_unstable_by(|a, b| {
            score_order(a.hit.score, b.hit.score).then_with(|| a.token.cmp(&b.token))
        });
        lists.push(rows);
    }
    aggregate::groups(ctx, &ranking::combine(ctx, lists)?)
}
