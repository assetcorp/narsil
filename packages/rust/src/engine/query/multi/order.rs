use super::super::constants::DEFAULT_RANK_CONSTANT;
use super::super::{QueryRun, documents::LocatedFields, sort_keys::SortPlan};
use super::{Context, capacity, moved, native, ranking::Row};
use crate::index::core_values::CoreStoredValues;
use crate::native::{status::query_accepted, workspace::with_workspace};
use crate::ordering::{KeyBatch, push_reduced};
use crate::{Result, ffi};

pub(super) fn append_keys<'a>(
    run: &QueryRun<'_>,
    plan: &SortPlan<'_>,
    ids: impl Iterator<Item = &'a str>,
    batch: &mut KeyBatch,
) -> Result<()> {
    let locations = ids.map(|id| run.locate(id)).collect::<Result<Vec<_>>>()?;
    let fields = LocatedFields::of(
        &run.snapshots,
        locations.iter().flatten().copied(),
        &plan.fields,
    )?;
    for (field, column) in batch.columns_mut().iter_mut().enumerate() {
        let mut stored = CoreStoredValues::default();
        for (at, location) in locations.iter().enumerate() {
            let value = location.and_then(|loc| fields.readers(loc)?[field].get(loc.ordinal));
            stored.push(value.as_deref())?;
            push_reduced(&stored, at as u32, plan.modes[field], column)?;
        }
    }
    Ok(())
}

#[repr(C)]
struct Weighted {
    offsets: *const u32,
    weights: *const f64,
    lists: u32,
    constant: u32,
    id_ranks: *const u32,
    count: u32,
}
#[repr(C)]
struct Rerank {
    scores: *const f64,
    count: u32,
    adapter: *const f64,
    id_ranks: *const u32,
    window: u32,
}
#[repr(C)]
struct Pins {
    id_ranks: *const u32,
    count: u32,
    positions: *const u64,
    pins: u32,
    depth: u32,
}
#[repr(C)]
struct Placed {
    entries: *mut i32,
    capacity: usize,
    count: u32,
    extra: u64,
}

unsafe extern "C" {
    fn narsil_weighted_order(
        workspace: *mut ffi::narsil_workspace,
        request: *const Weighted,
        output: *mut ffi::narsil_fusion_output,
    ) -> ffi::narsil_status;
    fn narsil_rerank(
        workspace: *mut ffi::narsil_workspace,
        request: *const Rerank,
        output: *mut ffi::narsil_fusion_output,
    ) -> ffi::narsil_status;
    fn narsil_place_merged_pins(
        workspace: *mut ffi::narsil_workspace,
        request: *const Pins,
        output: *mut Placed,
    ) -> ffi::narsil_status;
}

fn ordered(
    rows: Vec<Row>,
    apply: impl FnOnce(*mut ffi::narsil_workspace, &mut ffi::narsil_fusion_output) -> ffi::narsil_status,
) -> Result<Vec<Row>> {
    if rows.is_empty() {
        return Ok(rows);
    }
    let mut keys = vec![0; rows.len()];
    let mut scores = vec![0.; rows.len()];
    let mut output = ffi::narsil_fusion_output {
        keys: keys.as_mut_ptr(),
        scores: scores.as_mut_ptr(),
        capacity: u32::try_from(rows.len()).map_err(|_| capacity())?,
        count: 0,
    };
    with_workspace(|ws| query_accepted("merged ranking", apply(ws, &mut output)))?;
    if output.count != output.capacity {
        return Err(moved());
    }
    let mut slots: Vec<_> = rows.into_iter().map(Some).collect();
    keys.into_iter()
        .zip(scores)
        .map(|(i, score)| {
            let mut row = slots[i as usize].take().ok_or_else(moved)?;
            row.hit.score = score;
            Ok(row)
        })
        .collect()
}

fn ranks(ctx: &Context<'_>, rows: &[Row]) -> Result<Vec<u32>> {
    native::identities(
        rows.iter()
            .map(|r| (r.hit.id.as_str(), ctx.targets[r.target].index.name.as_str())),
    )
}

pub(super) fn weighted(ctx: &Context<'_>, lists: Vec<Vec<Row>>) -> Result<Vec<Row>> {
    let mut offsets = vec![0];
    let mut weights = Vec::new();
    let mut rows = Vec::new();
    for list in lists {
        if let Some(first) = list.first() {
            weights.push(ctx.targets[first.target].weight);
            rows.extend(list);
            offsets.push(rows.len() as u32);
        }
    }
    let ids = ranks(ctx, &rows)?;
    let input = Weighted {
        offsets: offsets.as_ptr(),
        weights: weights.as_ptr(),
        lists: weights.len() as u32,
        constant: ctx.merge.k.unwrap_or(DEFAULT_RANK_CONSTANT as u32),
        id_ranks: ids.as_ptr(),
        count: rows.len() as u32,
    };
    ordered(rows, |ws, out| unsafe {
        narsil_weighted_order(ws, &input, out)
    })
}

pub(super) fn rerank(ctx: &Context<'_>, rows: Vec<Row>, adapter: &[f64]) -> Result<Vec<Row>> {
    let scores: Vec<_> = rows.iter().map(|r| r.hit.score).collect();
    let ids = ranks(ctx, &rows[..adapter.len()])?;
    let input = Rerank {
        scores: scores.as_ptr(),
        count: rows.len() as u32,
        adapter: adapter.as_ptr(),
        id_ranks: ids.as_ptr(),
        window: adapter.len() as u32,
    };
    ordered(rows, |ws, out| unsafe { narsil_rerank(ws, &input, out) })
}

pub(super) fn pin_order(
    ctx: &Context<'_>,
    rows: &[Row],
    pins: &[Row],
    positions: &[u64],
) -> Result<(Vec<i32>, u64)> {
    let ids = native::identities(
        rows.iter()
            .chain(pins)
            .map(|r| (r.hit.id.as_str(), ctx.targets[r.target].index.name.as_str())),
    )?;
    let input = Pins {
        id_ranks: ids.as_ptr(),
        count: rows.len() as u32,
        positions: positions.as_ptr(),
        pins: positions.len() as u32,
        depth: ctx.window.depth.unwrap_or_default() as u32,
    };
    let mut entries = vec![0; ids.len()];
    let mut out = Placed {
        entries: entries.as_mut_ptr(),
        capacity: entries.len(),
        count: 0,
        extra: 0,
    };
    with_workspace(|ws| {
        query_accepted("merged pin placement", unsafe {
            narsil_place_merged_pins(ws, &input, &mut out)
        })
    })?;
    entries.truncate(out.count as usize);
    Ok((entries, out.extra))
}
