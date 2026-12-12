use super::super::{
    fusion::{fuse, resolve_fusion},
    gather::text_ranked,
    sort_keys::SortPlan,
    vector::{RankedHits, vector_hits},
};
use super::{
    Context, MergedResult, Ranking, SearchPlan, aggregate, budget, moved, native,
    output::{self, Reranker},
    page::{self, Cursor},
};
use crate::ordering::{KeyBatch, OwnedSortValue};
use crate::search::{
    keyword::KeywordHit,
    rankings::{RankedEntry, merge_rankings},
};
use crate::{FacetResult, QueryCoverage, Result};
use std::collections::HashMap;

#[derive(Clone)]
pub(super) struct Row {
    pub target: usize,
    pub hit: KeywordHit,
    pub token: String,
    pub key: Option<Vec<OwnedSortValue>>,
    pub pinned: bool,
}

impl RankedEntry for Row {
    fn ranking_score(&self) -> f64 {
        self.hit.score
    }
    fn ranking_id(&self) -> &str {
        &self.token
    }
}

type Leg = (usize, bool, RankedHits);

pub(super) fn rank(
    ctx: &Context<'_>,
    cursor: Cursor,
    rerank: Option<Reranker>,
) -> Result<MergedResult> {
    let mut lists = Vec::new();
    let mut size = 0;
    for (i, t) in ctx.targets.iter().enumerate() {
        ctx.control.check()?;
        let run = &ctx.runs[i];
        if t.plan != SearchPlan::Vector {
            let mut query = t.params.clone();
            query.limit = Some(ctx.window.needed);
            if !ctx.window.positional && cursor.anchor.is_some() {
                query.search_after = ctx.merge.search_after.clone();
            }
            if ctx.merge.pinned.is_some() {
                query.pinned = Some(Vec::new());
            }
            let text = text_ranked(run, &query)?;
            size += text.hits.len();
            budget(size)?;
            lists.push((i, false, text));
        }
        if t.plan != SearchPlan::Text {
            ctx.control.check()?;
            let vector = vector_hits(run, 0)?;
            size += vector.hits.len();
            budget(size)?;
            lists.push((i, true, vector));
        }
    }
    reduce(ctx, cursor, rerank, lists)
}

pub(super) fn combine(ctx: &Context<'_>, lists: Vec<Vec<Row>>) -> Result<Vec<Row>> {
    let Some(order) = &ctx.merge.sort else {
        return merge_rankings(lists, None);
    };
    let directions = SortPlan::of(order).directions;
    let mut batch = KeyBatch::new(directions.len());
    let mut rows: Vec<_> = lists.into_iter().flatten().collect();
    let mut positions = Vec::with_capacity(rows.len());
    for (i, row) in rows.iter_mut().enumerate() {
        let sort = ctx.targets[row.target]
            .params
            .sort
            .as_deref()
            .unwrap_or_default();
        let key = ctx.sort_values(row.target, &row.hit.id, &SortPlan::of(sort))?;
        batch.push_key(&key)?;
        row.key = Some(key);
        positions.push(i);
    }
    let ranks = batch.ranked()?;
    positions.sort_unstable_by(|&a, &b| {
        ranks
            .compare(a, b, &directions)
            .then_with(|| rows[a].token.cmp(&rows[b].token))
    });
    let mut slots: Vec<_> = rows.into_iter().map(Some).collect();
    Ok(positions
        .into_iter()
        .filter_map(|i| slots[i].take())
        .collect())
}

fn fused(ctx: &Context<'_>, text: &[Row], vector: &[Row]) -> Result<Vec<Row>> {
    let mut held = HashMap::new();
    let mut leg = |rows: &[Row]| {
        rows.iter()
            .take(ctx.window.fusion_depth)
            .map(|row| {
                held.entry(row.token.clone()).or_insert_with(|| row.clone());
                KeywordHit {
                    id: row.token.clone(),
                    score: row.hit.score,
                    components: None,
                }
            })
            .collect::<Vec<_>>()
    };
    let t = leg(text);
    let v = leg(vector);
    let hits = fuse(resolve_fusion(ctx.merge.hybrid.as_ref())?, &t, &v)?;
    hits.into_iter()
        .map(|hit| {
            let mut row = held.remove(&hit.id).ok_or_else(moved)?;
            row.hit.score = hit.score;
            Ok(row)
        })
        .collect()
}

pub(super) fn reduce(
    ctx: &Context<'_>,
    cursor: Cursor,
    rerank: Option<Reranker>,
    lists: Vec<Leg>,
) -> Result<MergedResult> {
    let (mut result, rows) = select(ctx, cursor, rerank, lists)?;
    result.hits = rows
        .iter()
        .map(|row| output::hit(ctx, row))
        .collect::<Result<_>>()?;
    Ok(result)
}

pub(super) fn select(
    ctx: &Context<'_>,
    cursor: Cursor,
    rerank: Option<Reranker>,
    lists: Vec<Leg>,
) -> Result<(MergedResult, Vec<Row>)> {
    let mut text = Vec::new();
    let mut vectors = Vec::new();
    let mut counts = Vec::new();
    let mut exact = true;
    let mut facets: Vec<(String, FacetResult)> = Vec::new();
    let mut work = 0usize;
    for (_, _, list) in &lists {
        work = work.saturating_add(list.hits.len());
        budget(work)?;
    }
    let ids = native::identities(lists.iter().flat_map(|(i, _, list)| {
        list.hits
            .iter()
            .map(|hit| (hit.id.as_str(), ctx.targets[*i].index.name.as_str()))
    }))?;
    let mut ids = ids.into_iter();
    for (i, semantic, list) in lists {
        let t = &ctx.targets[i];
        counts.push(list.total_matched);
        exact &= list.exact;
        if !semantic || !ctx.window.hybrid {
            for (field, facet) in list.facets.into_iter().flatten() {
                facets.push((t.common(&field).to_owned(), facet));
            }
        }
        let mut rows = Vec::with_capacity(list.hits.len());
        for hit in list.hits {
            let id = ids.next().ok_or_else(moved)?;
            rows.push(Row {
                target: i,
                hit,
                token: format!("{id:08x}"),
                key: None,
                pinned: false,
            });
        }
        if semantic {
            vectors.push(rows);
        } else {
            text.push(rows);
        }
    }
    let mut counts = native::Counts {
        total: native::totals(&counts, 1)?[0],
        exact: exact.into(),
        hybrid: ctx.window.hybrid.into(),
        ..Default::default()
    };
    let combine_leg = |lists| {
        if ctx.merge.ranking == Some(Ranking::Rank) {
            super::order::weighted(ctx, lists)
        } else {
            combine(ctx, lists)
        }
    };
    let keywords = !text.is_empty();
    let text = combine_leg(text)?;
    let vectors = combine_leg(vectors)?;
    let first = if keywords { &text } else { &vectors };
    let groups = if ctx.remote.is_none() {
        aggregate::groups(ctx, first)?
    } else {
        None
    };
    let facets = aggregate::facets(ctx, facets)?;
    let mut ranked = if ctx.window.hybrid {
        let depth = ctx.window.depth.unwrap_or(ctx.window.reach);
        counts.text = text.len().min(depth) as u64;
        counts.vectors = vectors.len().min(depth) as u64;
        counts.distinct = native::distinct(
            text.iter()
                .take(depth)
                .chain(vectors.iter().take(depth))
                .map(|row| {
                    (
                        row.hit.id.as_str(),
                        ctx.targets[row.target].index.name.as_str(),
                    )
                }),
        )?;
        fused(ctx, &text, &vectors)?
    } else if keywords {
        text
    } else {
        vectors
    };
    let uncut = if let Some(depth) = ctx.window.depth
        && ranked.len() > depth
    {
        ranked.split_off(depth)
    } else {
        Vec::new()
    };
    if let Some(plan) = rerank {
        ranked = output::rerank(ctx, plan, ranked)?;
    }
    counts.ranked = ranked.len() as u64;
    let placed = output::pins(ctx, ranked, uncut, &mut counts)?;
    let (count, exact) = native::count(&counts)?;
    let (positions, cursor) = page::select(ctx, cursor, &placed)?;
    let mut held: Vec<_> = placed.into_iter().map(Some).collect();
    let rows = positions
        .into_iter()
        .map(|i| held[i].take().ok_or_else(moved))
        .collect::<Result<_>>()?;
    let total = ctx.runs.iter().map(|r| r.snapshots.partitions.len()).sum();
    Ok((
        MergedResult {
            count,
            count_exact: exact,
            cursor,
            groups,
            facets,
            coverage: QueryCoverage {
                total_partitions: total,
                queried_partitions: total,
                ..Default::default()
            },
            analysis_stale: ctx.targets.iter().any(|t| t.index.analysis_stale()),
            ..Default::default()
        },
        rows,
    ))
}
