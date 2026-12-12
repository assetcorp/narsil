use super::capacity;
use super::constants::MAX_BINDING_BYTES;
use crate::ffi;
use crate::native::{status::query_accepted, workspace::with_workspace};
use crate::{ErrorCode, NarsilError, Result};

#[repr(C)]
struct Identities {
    units: *const u16,
    length: usize,
    offsets: *const u32,
    count: u32,
}

#[repr(C)]
struct Page {
    entries: *const u8,
    count: u32,
    offset: u32,
    limit: u32,
}

#[repr(C)]
struct Resume {
    page: Page,
    depth: u64,
    positional: u32,
    skip: u32,
    window: u32,
}

#[repr(C)]
struct Limits {
    depth: u64,
    offset: u32,
    limit: u32,
    window: u32,
    positional: u32,
    hybrid: u32,
    fixed: u32,
    rerank: u32,
    pins: u32,
}

#[derive(Default)]
#[repr(C)]
pub(super) struct Depths {
    pub needed: u32,
    pub fusion: u32,
    pub counted: u32,
}

#[derive(Default)]
#[repr(C)]
pub(super) struct Counts {
    pub total: u64,
    pub exact: u64,
    pub hybrid: u64,
    pub text: u64,
    pub vectors: u64,
    pub distinct: u64,
    pub ranked: u64,
    pub extra: u64,
}

unsafe extern "C" {
    fn narsil_merged_depths(request: *const Limits, output: *mut Depths) -> ffi::narsil_status;
    fn narsil_field_averages(
        documents: u64,
        lengths: *const u64,
        count: usize,
        averages: *mut f64,
    ) -> ffi::narsil_status;
    fn narsil_merged_count(input: *const Counts, totals: *mut u64) -> ffi::narsil_status;
    fn narsil_count_identities(
        workspace: *mut ffi::narsil_workspace,
        input: *const Identities,
        count: *mut u64,
    ) -> ffi::narsil_status;
    fn narsil_sparse_weights(
        weight: f64,
        constant: u32,
        ranks: *const u64,
        scores: *mut f64,
        count: u32,
    ) -> ffi::narsil_status;
    fn narsil_identity_ranks(
        workspace: *mut ffi::narsil_workspace,
        input: *const Identities,
        ranks: *mut u32,
    ) -> ffi::narsil_status;
    fn narsil_sum_statistics(
        parts: *const u64,
        count: usize,
        width: usize,
        totals: *mut u64,
    ) -> ffi::narsil_status;
    fn narsil_resume_merged_page(
        page: *const Resume,
        positions: *mut u32,
        capacity: usize,
        next: *mut u64,
    ) -> ffi::narsil_status;
}

pub(super) fn totals(parts: &[u64], width: usize) -> Result<Vec<u64>> {
    let mut totals = vec![0; width];
    let status =
        unsafe { narsil_sum_statistics(parts.as_ptr(), parts.len(), width, totals.as_mut_ptr()) };
    checked(status)?;
    Ok(totals)
}

fn checked(status: ffi::narsil_status) -> Result<()> {
    if status == ffi::NARSIL_NEEDS_ROOM {
        return Err(NarsilError::new(
            ErrorCode::SEARCH_TOTAL_OVERFLOW,
            "The search total exceeds the exact integer range",
        ));
    }
    query_accepted("merged statistics", status)
}

pub(super) fn depths(
    merge: &super::MergeOptions,
    depth: usize,
    positional: bool,
    hybrid: bool,
    rerank: usize,
) -> Result<Depths> {
    let limits = Limits {
        depth: depth as u64,
        offset: merge.offset.unwrap_or_default() as u32,
        limit: merge.limit.unwrap_or(super::DEFAULT_PAGE_SIZE) as u32,
        window: super::RESULT_WINDOW as u32,
        positional: positional.into(),
        hybrid: hybrid.into(),
        fixed: merge.hybrid.and_then(|h| h.depth).unwrap_or_default() as u32,
        rerank: u32::try_from(rerank).map_err(|_| capacity())?,
        pins: merge.pinned.as_ref().map_or(0, Vec::len) as u32,
    };
    let mut result = Depths::default();
    checked(unsafe { narsil_merged_depths(&limits, &mut result) })?;
    Ok(result)
}

pub(super) fn count(input: &Counts) -> Result<(u64, bool)> {
    let mut totals = [0; 2];
    checked(unsafe { narsil_merged_count(input, totals.as_mut_ptr()) })?;
    Ok((totals[0], totals[1] != 0))
}

pub(super) fn averages(documents: u64, lengths: &[u64]) -> Result<Vec<f64>> {
    let mut averages = vec![0.; lengths.len()];
    checked(unsafe {
        narsil_field_averages(
            documents,
            lengths.as_ptr(),
            lengths.len(),
            averages.as_mut_ptr(),
        )
    })?;
    Ok(averages)
}

pub(super) fn sparse_weights(weight: f64, k: u32, ranks: &[u64]) -> Result<Vec<f64>> {
    let count = u32::try_from(ranks.len()).map_err(|_| capacity())?;
    let mut scores = vec![0.; ranks.len()];
    query_accepted("group rank weighting", unsafe {
        narsil_sparse_weights(weight, k, ranks.as_ptr(), scores.as_mut_ptr(), count)
    })?;
    Ok(scores)
}

fn with_ids<'a, T>(
    pairs: impl Iterator<Item = (&'a str, &'a str)>,
    apply: impl FnOnce(&Identities) -> Result<T>,
) -> Result<T> {
    let mut units = Vec::new();
    let mut offsets = vec![0];
    for (id, index) in pairs {
        for value in [id, index] {
            if units.len() + value.len() > MAX_BINDING_BYTES / 2 {
                return Err(capacity());
            }
            units.extend(value.encode_utf16());
            offsets.push(units.len() as u32);
        }
    }
    let input = Identities {
        units: units.as_ptr(),
        length: units.len(),
        offsets: offsets.as_ptr(),
        count: (offsets.len() / 2) as u32,
    };
    apply(&input)
}

pub(super) fn distinct<'a>(pairs: impl Iterator<Item = (&'a str, &'a str)>) -> Result<u64> {
    with_ids(pairs, |input| {
        let mut count = 0;
        with_workspace(|ws| {
            query_accepted("merged identity count", unsafe {
                narsil_count_identities(ws, input, &mut count)
            })
        })?;
        Ok(count)
    })
}

pub(super) fn identities<'a>(pairs: impl Iterator<Item = (&'a str, &'a str)>) -> Result<Vec<u32>> {
    with_ids(pairs, |input| {
        let mut ranks = vec![0; input.count as usize];
        with_workspace(|ws| {
            query_accepted("index and document identity ordering", unsafe {
                narsil_identity_ranks(ws, input, ranks.as_mut_ptr())
            })
        })?;
        Ok(ranks)
    })
}

pub(super) struct Selection {
    pub positions: Vec<u32>,
    pub anchor: Option<usize>,
    pub next: u64,
}

pub(super) fn select(
    entries: &[u8],
    w: &super::Window,
    depth: usize,
    skip: usize,
) -> Result<Selection> {
    let page = Page {
        entries: entries.as_ptr(),
        count: u32::try_from(entries.len()).map_err(|_| capacity())?,
        offset: w.offset as u32,
        limit: w.limit as u32,
    };
    let mut positions = vec![0; 3 + w.limit];
    let request = Resume {
        page,
        depth: depth as u64,
        positional: w.positional.into(),
        skip: skip as u32,
        window: super::RESULT_WINDOW as u32,
    };
    let mut next = 0;
    checked(unsafe {
        narsil_resume_merged_page(&request, positions.as_mut_ptr(), positions.len(), &mut next)
    })?;
    let count = positions[0] as usize;
    let anchor = positions[1].checked_sub(1).map(|p| p as usize);
    positions.copy_within(3..3 + count, 0);
    positions.truncate(count);
    Ok(Selection {
        positions,
        anchor,
        next,
    })
}
