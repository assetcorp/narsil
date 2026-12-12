use std::cmp::Ordering;

use super::column::SortColumn;
use super::native::{SelectRequest, build_order, every_ordinal, sort_select};
use super::values::{OwnedSortValue, SortValues};
use crate::engine::SortDirection;
use crate::error::Result;

const MISSING_RANK: i32 = -1;

pub(crate) struct KeyBatch {
    columns: Vec<SortValues>,
}

pub(crate) struct RankedKeys {
    ranks: Vec<Vec<i32>>,
}

fn compare_rank(left: i32, right: i32, direction: SortDirection) -> Ordering {
    if left == right {
        return Ordering::Equal;
    }
    if left == MISSING_RANK {
        return Ordering::Greater;
    }
    if right == MISSING_RANK {
        return Ordering::Less;
    }
    match direction {
        SortDirection::Asc => left.cmp(&right),
        SortDirection::Desc => right.cmp(&left),
    }
}

impl KeyBatch {
    pub(crate) fn new(width: usize) -> KeyBatch {
        KeyBatch {
            columns: (0..width).map(|_| SortValues::default()).collect(),
        }
    }

    pub(crate) fn columns_mut(&mut self) -> &mut [SortValues] {
        &mut self.columns
    }

    pub(crate) fn push_key(&mut self, key: &[OwnedSortValue]) -> Result<()> {
        for (at, column) in self.columns.iter_mut().enumerate() {
            column.push(key.get(at).unwrap_or(&OwnedSortValue::Missing))?;
        }
        Ok(())
    }

    pub(crate) fn key(&self, row: usize) -> Vec<OwnedSortValue> {
        self.columns
            .iter()
            .map(|column| column.value(row))
            .collect()
    }

    pub(crate) fn select(
        mut self,
        mut descending: Vec<u8>,
        identities: &[u32],
    ) -> Result<Vec<usize>> {
        let mut tie_breaker = SortValues::default();
        for &rank in identities {
            tie_breaker.push_number(f64::from(rank))?;
        }
        self.columns.push(tie_breaker);
        descending.push(0);
        let count = self.columns.first().map_or(0, SortValues::len);
        if count == 0 {
            return Ok(Vec::new());
        }
        let live = every_ordinal(count);
        let empty = SortColumn::default();
        let columns: Vec<_> = self
            .columns
            .iter()
            .map(|column| crate::ffi::narsil_sort_column {
                current: column.view(),
                dirty: live.as_ptr(),
                dirty_words: live.len(),
                ..empty.view()
            })
            .collect();
        sort_select(&SelectRequest {
            columns: &columns,
            descending: &descending,
            filter: &live,
            live: &live,
            limit: u32::try_from(count).unwrap_or(u32::MAX),
            anchor: None,
        })
        .map(|rows| rows.into_iter().map(|n| n as usize).collect())
    }

    pub(crate) fn ranked(&self) -> Result<RankedKeys> {
        let ranks = self
            .columns
            .iter()
            .map(|column| Ok(build_order(column, &every_ordinal(column.len()))?.ranks))
            .collect::<Result<Vec<Vec<i32>>>>()?;
        Ok(RankedKeys { ranks })
    }
}

impl RankedKeys {
    pub(crate) fn compare(
        &self,
        left: usize,
        right: usize,
        directions: &[SortDirection],
    ) -> Ordering {
        self.ranks
            .iter()
            .zip(directions)
            .map(|(ranks, direction)| compare_rank(ranks[left], ranks[right], *direction))
            .find(|order| *order != Ordering::Equal)
            .unwrap_or(Ordering::Equal)
    }
}
