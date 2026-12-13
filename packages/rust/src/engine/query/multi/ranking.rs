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
use crate::search::{keyword::KeywordHit, rankings::merged_places};
use crate::{FacetResult, QueryCoverage, Result};
use std::collections::HashMap;

#[derive(Clone)]
pub(super) struct Row {
    pub target: usize,
    pub hit: KeywordHit,
    pub identity: u32,
    pub key: Option<Vec<OwnedSortValue>>,
    pub pinned: bool,
}

type Leg = (usize, bool, RankedHits);

pub(super) fn rank(ctx: &Context<'_>, cursor: Cursor, rerank: Option<Reranker>) -> Result<Local> {
    let mut lists = Vec::new();
    let mut size = 0;
    for (i, t) in ctx.targets.iter().enumerate() {
        ctx.control.check()?;
        let run = &ctx.runs[i];
        if t.plan != SearchPlan::Vector {
            let mut query = t.params.clone();
            query.limit = Some(ctx.window.needed.saturating_sub(1));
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
    let stage = prepare(ctx, cursor, rerank, lists)?;
    if ctx.merge.rerank.is_some() {
        let candidates = stage
            .placement
            .candidates(ctx, &stage.ranked, stage.cursor.depth)?;
        return Ok(Local::Rerank(Box::new(stage), candidates));
    }
    let (mut result, rows) = stage.select(ctx)?;
    result.hits = rows
        .iter()
        .map(|row| output::hit(ctx, row))
        .collect::<Result<_>>()?;
    Ok(Local::Ready(result))
}

pub(super) fn combine(ctx: &Context<'_>, lists: Vec<Vec<Row>>, grouped: bool) -> Result<Vec<Row>> {
    let count = lists.iter().map(Vec::len).sum();
    budget(count)?;
    let mut offsets = vec![0];
    let mut rows = Vec::with_capacity(count);
    for list in lists {
        rows.extend(list);
        offsets.push(rows.len() as u32);
    }
    let ids: Vec<_> = rows.iter().map(|row| row.identity).collect();
    let positions = if let Some(order) = &ctx.merge.sort {
        let mut batch = KeyBatch::new(order.len());
        if let Some(remote) = ctx.remote {
            for row in &mut rows {
                let key = remote[row.target].sort_key(&row.hit.id)?;
                if key.len() != order.len() {
                    return Err(moved());
                }
                batch.push_key(&key)?;
                row.key = Some(key);
            }
        } else {
            for group in rows.chunk_by(|a, b| a.target == b.target) {
                let run = &ctx.runs[group[0].target];
                let plan = SortPlan::of(run.params.sort.as_deref().ok_or_else(moved)?);
                if plan.width() != order.len() {
                    return Err(moved());
                }
                super::order::append_keys(
                    run,
                    &plan,
                    group.iter().map(|row| row.hit.id.as_str()),
                    &mut batch,
                )?;
            }
            for (at, row) in rows.iter_mut().enumerate() {
                row.key = Some(batch.key(at));
            }
        }
        batch.select(SortPlan::of(order).descending(), &ids)?
    } else {
        if grouped {
            offsets = (0..=count as u32).collect();
        } else if offsets.len() <= 2 {
            return Ok(rows);
        }
        let scores: Vec<_> = rows.iter().map(|row| row.hit.score).collect();
        merged_places(&offsets, Some(&scores), &ids, count)?
    };
    if positions.len() != count {
        return Err(moved());
    }
    let mut slots: Vec<_> = rows.into_iter().map(Some).collect();
    positions
        .into_iter()
        .map(|i| slots.get_mut(i).and_then(Option::take).ok_or_else(moved))
        .collect()
}

fn fused(ctx: &Context<'_>, text: &[Row], vector: &[Row]) -> Result<Vec<Row>> {
    let mut held = HashMap::new();
    let mut leg = |rows: &[Row]| {
        rows.iter()
            .take(ctx.window.fusion_depth)
            .map(|row| {
                let id = format!("{:08x}", row.identity);
                held.entry(id.clone()).or_insert_with(|| row.clone());
                KeywordHit {
                    id,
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

pub(super) enum Local {
    Ready(MergedResult),
    Rerank(Box<Stage>, output::Candidates),
}

impl Local {
    pub(super) fn finish(self, ctx: &Context<'_>) -> Result<MergedResult> {
        match self {
            Self::Ready(result) => Ok(result),
            Self::Rerank(stage, mut candidates) => {
                let (mut result, rows) = stage.select(ctx)?;
                for row in rows {
                    let mut hit = output::metadata(ctx, &row);
                    candidates[row.target].fill(&mut hit)?;
                    result.hits.push(super::IndexedHit {
                        index: ctx.targets[row.target].index.name.clone(),
                        hit,
                    });
                }
                Ok(result)
            }
        }
    }
}

pub(super) struct Stage {
    ranked: Vec<Row>,
    uncut: Vec<Row>,
    placement: output::Placement,
    counts: native::Counts,
    cursor: Cursor,
    result: MergedResult,
}

pub(super) fn select(
    ctx: &Context<'_>,
    cursor: Cursor,
    rerank: Option<Reranker>,
    lists: Vec<Leg>,
) -> Result<(MergedResult, Vec<Row>)> {
    prepare(ctx, cursor, rerank, lists)?.select(ctx)
}

fn prepare(
    ctx: &Context<'_>,
    cursor: Cursor,
    rerank: Option<Reranker>,
    lists: Vec<Leg>,
) -> Result<Stage> {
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
                identity: id,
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
            combine(ctx, lists, false)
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
    counts.ranked = ranked.len() as u64;
    let placement = output::prepare(ctx, &ranked, rerank, cursor.depth)?;
    let total = ctx.runs.iter().map(|r| r.snapshots.partitions.len()).sum();
    Ok(Stage {
        ranked,
        uncut,
        placement,
        counts,
        cursor,
        result: MergedResult {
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
    })
}

impl Stage {
    fn select(self, ctx: &Context<'_>) -> Result<(MergedResult, Vec<Row>)> {
        let Self {
            placement,
            ranked,
            uncut,
            mut counts,
            cursor,
            mut result,
        } = self;
        let placed = placement.finish(ctx, ranked, uncut, &mut counts)?;
        (result.count, result.count_exact) = native::count(&counts)?;
        let (positions, cursor) = page::select(ctx, cursor, &placed)?;
        let mut held: Vec<_> = placed.into_iter().map(Some).collect();
        let rows = positions
            .into_iter()
            .map(|i| held[i].take().ok_or_else(moved))
            .collect::<Result<_>>()?;
        result.cursor = cursor;
        Ok((result, rows))
    }
}
