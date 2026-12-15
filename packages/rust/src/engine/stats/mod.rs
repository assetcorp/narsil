mod memory;

use super::Narsil;
use super::index::IndexState;
use crate::engine::memory::{read_process_memory, read_resident_bytes};
use crate::error::Result;
use crate::value::Value;
use memory::partition_bytes;

#[derive(Debug, Clone, PartialEq)]
pub struct IndexStats {
    pub document_count: u64,
    pub partition_count: usize,
    pub estimated_memory_bytes: u64,
    pub saved_bytes: Option<u64>,
    pub log_bytes: Option<u64>,
    pub language: String,
    pub schema: Value,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PartitionStats {
    pub partition_id: usize,
    pub document_count: u64,
    pub estimated_memory_bytes: u64,
    pub saved_bytes: Option<u64>,
    pub log_bytes: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MemoryStats {
    pub process_resident_bytes: Option<u64>,
    pub process_limit_bytes: Option<u64>,
    pub estimated_index_bytes: u64,
    pub open_index_count: usize,
}

fn vector_bytes(index: &IndexState) -> u64 {
    u64::try_from(index.vectors.memory_bytes()).unwrap_or(u64::MAX)
}

fn partition_stats(index: &IndexState) -> Vec<PartitionStats> {
    let log = index.log();
    let saved = log.map(|log| log.saved_size());
    index
        .partitions()
        .iter()
        .enumerate()
        .map(|(partition_id, partition)| {
            let snapshot = partition.snapshot();
            let id = u32::try_from(partition_id).unwrap_or(u32::MAX);
            PartitionStats {
                partition_id,
                document_count: snapshot.document_count(),
                estimated_memory_bytes: partition_bytes(&snapshot),
                saved_bytes: saved.as_ref().map(|saved| saved.partition_bytes(id)),
                log_bytes: log.and_then(|log| log.partition_log_bytes(id)),
            }
        })
        .collect()
}

pub(crate) fn text_bytes(index: &IndexState) -> u64 {
    partition_stats(index)
        .iter()
        .fold(0u64, |total, partition| {
            total.saturating_add(partition.estimated_memory_bytes)
        })
}

pub(crate) fn index_bytes(index: &IndexState) -> u64 {
    partition_stats(index)
        .iter()
        .fold(vector_bytes(index), |total, partition| {
            total.saturating_add(partition.estimated_memory_bytes)
        })
}

impl Narsil {
    pub fn get_stats(&self, index: &str) -> Result<IndexStats> {
        self.inner.guard_shutdown()?;
        if self.inner.open_index_named(index).is_none()
            && let Some(closed) = self.inner.lifecycle.closed_index(index)
        {
            return Ok(IndexStats {
                document_count: closed.document_count,
                partition_count: closed.partition_count,
                estimated_memory_bytes: 0,
                saved_bytes: closed.saved_bytes,
                log_bytes: None,
                language: closed.language,
                schema: closed.config.schema.clone(),
            });
        }
        self.inner.read_index(index, |index| {
            let partitions = partition_stats(index);
            let document_count = partitions
                .iter()
                .map(|partition| partition.document_count)
                .sum();
            let estimated_memory_bytes = partitions
                .iter()
                .fold(vector_bytes(index), |total, partition| {
                    total.saturating_add(partition.estimated_memory_bytes)
                });
            let log = index.log();
            Ok(IndexStats {
                document_count,
                partition_count: partitions.len(),
                estimated_memory_bytes,
                saved_bytes: log.map(|log| log.saved_size().bytes),
                log_bytes: log.and_then(|log| log.log_bytes()),
                language: index.analyser().language().name().to_string(),
                schema: index.config().schema.clone(),
            })
        })
    }

    pub fn get_partition_stats(&self, index: &str) -> Result<Vec<PartitionStats>> {
        self.inner.guard_shutdown()?;
        if self.inner.open_index_named(index).is_none() && self.inner.lifecycle.holds_closed(index)
        {
            return Ok(Vec::new());
        }
        self.inner
            .read_index(index, |current| Ok(partition_stats(current)))
    }

    pub fn get_memory_stats(&self) -> MemoryStats {
        let indexes = self.inner.index_list();
        let estimated_index_bytes = indexes.iter().fold(0u64, |total, index| {
            total.saturating_add(index_bytes(index))
        });
        MemoryStats {
            process_resident_bytes: read_resident_bytes(),
            process_limit_bytes: read_process_memory().map(|memory| memory.limit_bytes),
            estimated_index_bytes,
            open_index_count: indexes.len(),
        }
    }
}
