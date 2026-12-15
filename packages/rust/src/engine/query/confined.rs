use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

use crate::config::Bm25Params;
use crate::engine::index::IndexState;
use crate::index::partition::PartitionSnapshot;
use crate::search::stats::QueryStats;

#[derive(Debug, Clone, Default, PartialEq)]
pub struct SuppliedStatistics {
    pub total_documents: f64,
    pub doc_frequencies: HashMap<String, f64>,
    pub average_field_lengths: BTreeMap<String, f64>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct PartitionQuery {
    pub index_uuid: Option<String>,
    pub partition_ids: Vec<u32>,
    pub global_stats: Option<SuppliedStatistics>,
    pub rescore_window: Option<usize>,
    pub index_bm25: Option<Bm25Params>,
}

impl PartitionQuery {
    pub(crate) fn require_index(&self, index: &IndexState) -> crate::Result<()> {
        if let Some(uuid) = &self.index_uuid
            && index
                .replicated_copy()
                .is_none_or(|copy| copy.uuid != *uuid)
        {
            return Err(crate::error::index_not_found(&index.name));
        }
        Ok(())
    }

    pub(crate) fn query_stats(&self) -> Option<QueryStats> {
        let supplied = self.global_stats.as_ref()?;
        Some(QueryStats {
            total_documents: supplied.total_documents,
            averages: supplied.average_field_lengths.clone(),
            frequencies: supplied.doc_frequencies.clone(),
        })
    }

    pub(crate) fn holds(&self, position: usize) -> bool {
        self.partition_ids
            .iter()
            .any(|&partition_id| partition_id as usize == position)
    }

    pub(crate) fn held_count(&self, partition_count: usize) -> usize {
        let mut held: Vec<u32> = self
            .partition_ids
            .iter()
            .copied()
            .filter(|&partition_id| (partition_id as usize) < partition_count)
            .collect();
        held.sort_unstable();
        held.dedup();
        held.len()
    }

    pub(crate) fn confine(
        &self,
        index: &IndexState,
        partitions: Vec<Arc<PartitionSnapshot>>,
    ) -> Vec<Arc<PartitionSnapshot>> {
        let empty = Arc::new(PartitionSnapshot::new(index.track_positions));
        partitions
            .into_iter()
            .enumerate()
            .map(|(position, snapshot)| {
                if self.holds(position) {
                    snapshot
                } else {
                    Arc::clone(&empty)
                }
            })
            .collect()
    }
}
