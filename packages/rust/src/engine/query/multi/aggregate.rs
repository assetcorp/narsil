use super::super::grouping::{fold_documents, group_values, hits_kept_per_group};
use super::{Context, budget, output, ranking::Row};
use crate::engine::vectors::paths::value_at;
use crate::native::{status::query_accepted, workspace::with_workspace};
use crate::{
    ErrorCode, FacetResult, FacetSpec, IndexedGroup, NarsilError, Result, SortDirection, Value, ffi,
};
use std::collections::{BTreeMap, HashMap};

#[repr(C)]
struct Buckets {
    keys: *const u32,
    counts: *const u64,
    count: usize,
    ranks: *const u32,
    distinct: u32,
    ascending: u32,
    limit: u32,
}

unsafe extern "C" {
    fn narsil_merge_wide_facets(
        workspace: *mut ffi::narsil_workspace,
        input: *const Buckets,
        order: *mut u32,
        totals: *mut u64,
    ) -> ffi::narsil_status;
}

fn combine(rows: Vec<FacetResult>, spec: &FacetSpec) -> Result<FacetResult> {
    let mut keys = Vec::new();
    let mut counts = Vec::new();
    let mut labels = BTreeMap::new();
    for row in &rows {
        for (value, _) in &row.values {
            labels.insert(value, 0u32);
        }
    }
    let count = labels.len();
    let limit = spec.limit.filter(|n| *n > 0).unwrap_or(count).min(count);
    let ranks: Vec<_> = (0..count as u32).collect();
    for (i, key) in labels.values_mut().enumerate() {
        *key = i as u32;
    }
    for row in &rows {
        keys.push(count as u32);
        counts.push(row.error_bound);
        for (label, n) in &row.values {
            keys.push(labels[label]);
            counts.push(*n);
        }
    }
    let names: Vec<_> = labels.into_keys().collect();
    let input = Buckets {
        keys: keys.as_ptr(),
        counts: counts.as_ptr(),
        count: keys.len(),
        ranks: ranks.as_ptr(),
        distinct: count as u32,
        ascending: u32::from(spec.sort == Some(SortDirection::Asc)),
        limit: limit as u32,
    };
    let mut order = vec![0; limit];
    let mut totals = vec![0; count + 1];
    let status =
        with_workspace(|ws| {
            Ok(unsafe {
                narsil_merge_wide_facets(ws, &input, order.as_mut_ptr(), totals.as_mut_ptr())
            })
        })?;
    if status == ffi::NARSIL_NEEDS_ROOM {
        return Err(NarsilError::new(
            ErrorCode::SEARCH_TOTAL_OVERFLOW,
            "The facet total exceeds the exact integer range",
        ));
    }
    query_accepted("merged facets", status)?;
    let values = order
        .into_iter()
        .map(|key| (names[key as usize].clone(), totals[key as usize]))
        .collect();
    Ok(FacetResult {
        values,
        count: limit,
        error_bound: totals[count],
    })
}

pub(super) fn facets(
    ctx: &Context<'_>,
    rows: Vec<(String, FacetResult)>,
) -> Result<Option<Vec<(String, FacetResult)>>> {
    let Some(config) = &ctx.merge.facets else {
        return Ok(None);
    };
    let mut work = rows.len();
    let mut sources: HashMap<_, Vec<_>> = HashMap::new();
    for (field, row) in rows {
        work += row.values.len();
        budget(work)?;
        sources.entry(field).or_default().push(row);
    }
    let mut result = Vec::new();
    for (field, spec) in config {
        if let Some(rows) = sources.remove(field) {
            result.push((field.clone(), combine(rows, spec)?));
        }
    }
    Ok(Some(result))
}

pub(super) fn groups(ctx: &Context<'_>, rows: &[Row]) -> Result<Option<Vec<IndexedGroup>>> {
    let Some(config) = &ctx.merge.group else {
        return Ok(None);
    };
    if rows.is_empty() || config.limit == Some(0) {
        return Ok(Some(Vec::new()));
    }
    budget(rows.len().saturating_mul(config.fields.len().max(1)))?;
    let mut columns = vec![Vec::with_capacity(rows.len()); config.fields.len()];
    let mut documents = Vec::new();
    for row in rows {
        ctx.control.check()?;
        let doc = output::document(ctx, row)?;
        let target = &ctx.targets[row.target];
        for (field, column) in config.fields.iter().zip(&mut columns) {
            column.push(
                value_at(&doc, target.local(field))
                    .cloned()
                    .unwrap_or(Value::Null),
            );
        }
        if config.reduce.is_some() {
            documents.push(doc);
        }
    }
    let mut members = if columns.is_empty() {
        vec![(0..rows.len()).collect::<Vec<_>>()]
    } else {
        let grouped = group_values(&columns, rows.len())?;
        let mut members = vec![Vec::new(); grouped.heads.len()];
        for (position, key) in grouped.keys.iter().enumerate() {
            members[*key as usize].push(position);
        }
        members
    };
    members.truncate(config.limit.unwrap_or(usize::MAX));
    let mut groups = Vec::with_capacity(members.len());
    for positions in members {
        let Some(&head) = positions.first() else {
            continue;
        };
        let row = &rows[head];
        let doc = output::document(ctx, row)?;
        let mut values = Vec::new();
        for field in &config.fields {
            if !values.iter().any(|(path, _)| path == field) {
                let value = value_at(&doc, ctx.targets[row.target].local(field)).cloned();
                values.push((field.clone(), value));
            }
        }
        let (reduced, reducer_error) = match &config.reduce {
            Some(reducer) => fold_documents(
                reducer,
                positions
                    .iter()
                    .map(|&i| (Some(documents[i].as_ref()), rows[i].hit.score)),
            ),
            None => (None, None),
        };
        let hits = positions
            .iter()
            .take(hits_kept_per_group(config.max_per_group))
            .map(|&i| output::hit(ctx, &rows[i]))
            .collect::<Result<_>>()?;
        groups.push(IndexedGroup {
            values,
            reduced,
            reducer_error,
            hits,
        });
    }
    Ok(Some(groups))
}
