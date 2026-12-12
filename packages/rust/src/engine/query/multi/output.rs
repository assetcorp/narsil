use super::super::{
    highlight::highlight_hits,
    pinned::PinAccess,
    projection::{Projection, project_document, resolve_projection},
    public_components,
    rerank::{PageDocuments, page_candidates, rerank_text_of, resolve_rerank, score_documents},
};
use super::{
    Context, IndexedHit, MergeOptions, moved, native, order, prepare::Target, ranking::Row,
};
use crate::search::keyword::KeywordHit;
use crate::{ErrorCode, Hit, Map, NarsilError, Result};
use std::sync::Arc;

pub(super) fn document(ctx: &Context<'_>, row: &Row) -> Result<Arc<Map>> {
    let p = Projection::whole_documents(&ctx.targets[row.target].index);
    ctx.document(row.target, &row.hit.id, &p)?.ok_or_else(moved)
}

pub(super) fn metadata(ctx: &Context<'_>, row: &Row) -> Hit {
    let q = &ctx.targets[row.target].params;
    Hit {
        id: row.hit.id.clone(),
        score: (ctx.merge.sort.is_none() || ctx.merge.include_scores == Some(true))
            .then_some(row.hit.score),
        document: Map::new(),
        score_components: if q.include_score_components == Some(true) {
            row.hit.components.clone().map(public_components)
        } else {
            None
        },
        highlights: None,
    }
}

pub(super) fn hit(ctx: &Context<'_>, row: &Row) -> Result<IndexedHit> {
    ctx.control.check()?;
    let run = &ctx.runs[row.target];
    let q = run.params;
    let projection = resolve_projection(q.document.as_ref(), run.index);
    let doc = ctx
        .document(row.target, &row.hit.id, &projection)?
        .ok_or_else(moved)?;
    let mut hit = metadata(ctx, row);
    hit.document = Arc::unwrap_or_clone(doc);
    let full = (ctx.remote.is_some() && q.highlight.is_some())
        .then(|| Projection::whole_documents(run.index));
    highlight_hits(
        run.index,
        &run.snapshots.layout,
        &run.snapshots.partitions,
        q,
        std::slice::from_mut(&mut hit),
        full.as_ref().unwrap_or(&projection),
    )?;
    hit.document = project_document(&hit.document, &projection.shape);
    Ok(IndexedHit {
        index: run.index.name.clone(),
        hit,
    })
}

pub(super) fn observe(
    engine: &crate::Narsil,
    request: &super::MultiQuery,
    result: &super::MergedResult,
) {
    let plugins = &engine.inner.plugins;
    if plugins.is_empty() {
        return;
    }
    for target in &request.searches {
        let selected = |rows: &[IndexedHit]| {
            rows.iter()
                .filter(|h| h.index == target.index)
                .map(|h| h.hit.clone())
                .collect::<Vec<_>>()
        };
        let groups = result.groups.as_ref().map(|all| {
            all.iter()
                .filter_map(|group| {
                    let hits = selected(&group.hits);
                    (!hits.is_empty()).then(|| crate::GroupResult {
                        values: group.values.clone(),
                        hits,
                        reduced: group.reduced.clone(),
                        reducer_error: group.reducer_error.clone(),
                    })
                })
                .collect()
        });
        let reply = crate::QueryResult {
            hits: selected(&result.hits),
            groups,
            count: result.count,
            count_exact: result.count_exact,
            elapsed: result.elapsed,
            cursor: result.cursor.clone(),
            facets: result.facets.clone(),
            coverage: result.coverage,
            analysis_stale: result.analysis_stale,
        };
        plugins.after(|plugin| plugin.after_search(&target.index, &target.query, &reply));
    }
}

pub(super) struct Reranker {
    pub window: usize,
    adapter: String,
    query: String,
    fields: Vec<Vec<String>>,
}

pub(super) fn reranker(
    targets: &[Target],
    merge: &MergeOptions,
    depth: Option<usize>,
) -> Result<Option<Reranker>> {
    let Some(config) = &merge.rerank else {
        return Ok(None);
    };
    let mut fields = Vec::new();
    let mut settings = None;
    let mismatch = || {
        NarsilError::new(
            ErrorCode::RERANK_CONFIG_INVALID,
            "Provide a common rerank query",
        )
    };
    for t in targets {
        let mut local = config.clone();
        local.fields = config
            .fields
            .iter()
            .map(|f| t.local(f).to_owned())
            .collect();
        let query = config
            .query
            .clone()
            .or_else(|| t.default_text.clone())
            .filter(|s| !s.trim().is_empty());
        let plan = resolve_rerank(
            &t.params,
            &local,
            &t.index.schema,
            depth,
            t.index.vectors.adapters().rerank_settings().max_window,
            query,
        )?;
        fields.push(plan.fields);
        if let Some((_, ref text)) = settings
            && *text != plan.query
        {
            return Err(mismatch());
        }
        settings = Some((plan.window, plan.query));
    }
    let (window, query) = settings.ok_or_else(mismatch)?;
    Ok(Some(Reranker {
        adapter: config.adapter.clone(),
        fields,
        query,
        window,
    }))
}

pub(super) struct Placement {
    entries: Vec<u64>,
    selected: Vec<Row>,
    plan: Option<Reranker>,
    texts: Vec<String>,
}

fn permitted(ctx: &Context<'_>, access: &mut PinAccess, target: usize, id: &str) -> Result<bool> {
    let run = &ctx.runs[target];
    if let Some(documents) = ctx.remote {
        return Ok(documents[target].documents.contains_key(id));
    }
    let Some(loc) = run.locate(id)? else {
        return Ok(false);
    };
    if ctx.control.engine.inner.plugins.is_empty() {
        return Ok(true);
    }
    access.permits(target, run.scope, &run.snapshots, loc)
}

pub(super) fn prepare(
    ctx: &Context<'_>,
    ranked: &[Row],
    plan: Option<Reranker>,
    cursor_depth: usize,
) -> Result<Placement> {
    let mut entries = Vec::new();
    let mut selected = Vec::new();
    let mut access = PinAccess::default();
    for pin in ctx.merge.pinned.iter().flatten() {
        let target = ctx
            .targets
            .iter()
            .position(|t| t.index.name == pin.index)
            .ok_or_else(moved)?;
        if !permitted(ctx, &mut access, target, &pin.doc_id)? {
            continue;
        }
        entries.push(pin.position as u64);
        selected.push(Row {
            target,
            identity: 0,
            key: None,
            pinned: true,
            hit: KeywordHit {
                id: pin.doc_id.clone(),
                score: 0.,
                components: None,
            },
        });
    }
    let mut texts = Vec::new();
    if let Some(plan) = &plan {
        let start = cursor_depth.saturating_add(ctx.window.offset);
        let has_page = ctx.window.limit > 0
            && (start < ranked.len()
                || (!selected.is_empty()
                    && start < order::pin_order(ctx, ranked, &selected, &entries)?.0.len()));
        if has_page {
            for row in ranked.iter().take(plan.window) {
                ctx.control.check()?;
                texts.push(rerank_text_of(
                    document(ctx, row)?.as_ref(),
                    &plan.fields[row.target],
                ));
            }
        }
    }
    Ok(Placement {
        entries,
        selected,
        plan,
        texts,
    })
}

impl Placement {
    pub(super) fn candidates(
        &self,
        ctx: &Context<'_>,
        ranked: &[Row],
        depth: usize,
    ) -> Result<Candidates> {
        let start = depth.saturating_add(ctx.window.offset);
        let limit = ctx.window.limit;
        let page: Vec<_> = if self.selected.is_empty() {
            ranked.iter().skip(start).take(limit).collect()
        } else {
            order::pin_order(ctx, ranked, &self.selected, &self.entries)?
                .0
                .into_iter()
                .take(ctx.window.depth.unwrap_or(usize::MAX))
                .skip(start)
                .take(limit)
                .map(|i| {
                    if i < 0 {
                        &self.selected[(-1 - i) as usize]
                    } else {
                        &ranked[i as usize]
                    }
                })
                .collect()
        };
        let window: Vec<_> = ranked.iter().take(self.texts.len()).collect();
        let mut ids = vec![Vec::new(); ctx.targets.len()];
        for row in page_candidates(&page, &window, |r| (r.target, r.hit.id.as_str())) {
            ids[row.target].push(row.hit.id.as_str());
        }
        ctx.runs
            .iter()
            .zip(ids)
            .map(|(run, ids)| {
                ctx.control.check()?;
                if ids.is_empty() {
                    return Ok(PageDocuments::default());
                }
                let projection = resolve_projection(run.params.document.as_ref(), run.index);
                PageDocuments::read(
                    run.index,
                    &run.snapshots,
                    run.params,
                    &projection,
                    ids.into_iter(),
                )
            })
            .collect()
    }

    pub(super) fn finish(
        self,
        ctx: &Context<'_>,
        mut ranked: Vec<Row>,
        uncut: Vec<Row>,
        counts: &mut native::Counts,
    ) -> Result<Vec<Row>> {
        let Self {
            entries,
            selected,
            plan,
            texts,
        } = self;
        if let Some(plan) = plan {
            ctx.control.check()?;
            let scores = score_documents(
                &ctx.control.engine.inner.adapters,
                &plan.adapter,
                &plan.query,
                texts,
            )?;
            ctx.control.check()?;
            if !scores.is_empty() {
                ranked = order::rerank(ctx, ranked, &scores)?;
            }
        }
        if selected.is_empty() {
            return Ok(ranked);
        }
        let (order, extra) = order::pin_order(ctx, &ranked, &selected, &entries)?;
        counts.extra = if extra > 0 && !uncut.is_empty() {
            ranked.extend(uncut);
            order::pin_order(ctx, &ranked, &selected, &entries)?.1
        } else {
            extra
        };
        let mut held: Vec<_> = ranked.into_iter().map(Some).collect();
        order
            .into_iter()
            .take(ctx.window.depth.unwrap_or(usize::MAX))
            .map(|i| {
                if i < 0 {
                    Ok(selected[(-1 - i) as usize].clone())
                } else {
                    held[i as usize].take().ok_or_else(moved)
                }
            })
            .collect()
    }
}

pub(super) type Candidates = Vec<PageDocuments>;
