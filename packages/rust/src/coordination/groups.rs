use crate::engine::GroupReducer;
use crate::engine::query::grouping::{fold_documents, group_values};
use crate::value::Map;

pub fn fold_group_reducer<'d>(
    reduce: &GroupReducer,
    rows: impl Iterator<Item = (Option<&'d Map>, f64)>,
) -> (Option<Value>, Option<String>) {
    fold_documents(reduce, rows)
}
use crate::error::{ErrorCode, NarsilError, Result};
use crate::ffi;
use crate::native::status::core_refused;
use crate::native::workspace::with_workspace;
use crate::value::Value;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValueGroups {
    pub keys: Vec<u32>,
    pub heads: Vec<usize>,
}

pub fn group_identities(columns: &[Vec<Value>], count: usize) -> Result<ValueGroups> {
    let groups = group_values(columns, count)?;
    Ok(ValueGroups {
        keys: groups.keys,
        heads: groups.heads,
    })
}

pub struct GroupMergeRequest<'a> {
    pub keys: &'a [u32],
    pub offsets: &'a [u32],
    pub scores: Option<&'a [f64]>,
    pub score_present: Option<&'a [u32]>,
    pub ranks: &'a [u32],
    pub id_ranks: &'a [u32],
    pub sorted: bool,
    pub max_per_group: u32,
    pub limit: Option<u32>,
    pub key_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MergedGroup {
    pub key: u32,
    pub members: Vec<(usize, usize)>,
}

fn exceeds_layout() -> NarsilError {
    NarsilError::new(
        ErrorCode::CONFIG_INVALID,
        "The grouped results exceed the merge layout",
    )
}

pub fn merge_groups(request: &GroupMergeRequest<'_>) -> Result<Vec<MergedGroup>> {
    let entries = request.ranks.len();
    if u32::try_from(entries).is_err() || u32::try_from(request.key_count).is_err() {
        return Err(exceeds_layout());
    }
    let scores = request.scores.unwrap_or_default();
    let present = request.score_present.unwrap_or_default();
    let mut keys = vec![0u32; request.key_count];
    let mut offsets = vec![0u32; request.key_count + 1];
    let mut sources = vec![0u32; entries];
    let mut indices = vec![0u32; entries];
    let native_request = ffi::narsil_group_merge_request {
        keys: request.keys.as_ptr(),
        key_count: request.keys.len(),
        offsets: request.offsets.as_ptr(),
        offset_count: request.offsets.len(),
        scores: scores.as_ptr(),
        score_count: scores.len(),
        score_present: present.as_ptr(),
        score_present_count: present.len(),
        ranks: request.ranks.as_ptr(),
        rank_count: request.ranks.len(),
        id_ranks: request.id_ranks.as_ptr(),
        id_rank_count: request.id_ranks.len(),
        has_scores: u32::from(request.scores.is_some()),
        has_score_present: u32::from(request.score_present.is_some()),
        sorted: u32::from(request.sorted),
        max_per_group: request.max_per_group,
        has_limit: u32::from(request.limit.is_some()),
        limit: request.limit.unwrap_or(0),
    };
    let mut output = ffi::narsil_group_merge_output {
        keys: keys.as_mut_ptr(),
        key_capacity: keys.len(),
        offsets: offsets.as_mut_ptr(),
        offset_capacity: offsets.len(),
        sources: sources.as_mut_ptr(),
        source_capacity: sources.len(),
        indices: indices.as_mut_ptr(),
        index_capacity: indices.len(),
        count: 0,
    };
    let status = with_workspace(|workspace| {
        Ok(unsafe { ffi::narsil_merge_groups(workspace, &native_request, &mut output) })
    })?;
    if status != ffi::NARSIL_OK {
        return Err(core_refused("a merge of groups", status));
    }
    let found = output.count as usize;
    let mut merged = Vec::with_capacity(found);
    for group in 0..found {
        let range = offsets[group] as usize..offsets[group + 1] as usize;
        merged.push(MergedGroup {
            key: keys[group],
            members: range
                .map(|at| (sources[at] as usize, indices[at] as usize))
                .collect(),
        });
    }
    Ok(merged)
}
