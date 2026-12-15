use std::sync::Arc;

use crate::error::{ErrorCode, NarsilError, Result};
use crate::vector::field::VectorField;

use super::IndexVectors;

#[derive(Debug, Clone, PartialEq)]
pub struct VectorMaintenanceStatus {
    pub field_name: String,
    pub tombstone_ratio: f64,
    pub graph_count: u32,
    pub buffer_size: u64,
    pub building: bool,
    pub waiting_for_memory: bool,
    pub loading_from_files: bool,
    pub estimated_compact_ms: u64,
    pub estimated_optimize_ms: u64,
}

impl IndexVectors {
    fn chosen(&self, index_name: &str, field: Option<&str>) -> Result<Vec<&Arc<VectorField>>> {
        let Some(path) = field else {
            return Ok(self.fields.iter().map(|entry| &entry.field).collect());
        };
        match self.field(path) {
            Some(found) => Ok(vec![found]),
            None => Err(NarsilError::new(
                ErrorCode::INDEX_NOT_FOUND,
                format!("Vector field \"{path}\" not found in index \"{index_name}\""),
            )
            .with_details([
                ("indexName", crate::value::Value::from(index_name)),
                ("fieldName", crate::value::Value::from(path)),
            ])),
        }
    }

    pub(crate) fn compact(&self, index_name: &str, field: Option<&str>) -> Result<()> {
        for chosen in self.chosen(index_name, field)? {
            chosen.compact()?;
        }
        Ok(())
    }

    pub(crate) fn optimize(&self, index_name: &str, field: Option<&str>) -> Result<()> {
        for chosen in self.chosen(index_name, field)? {
            chosen.optimize()?;
            chosen.wait_for_builds()?;
        }
        Ok(())
    }

    pub(crate) fn maintenance_status(&self) -> Vec<VectorMaintenanceStatus> {
        self.fields
            .iter()
            .map(|entry| {
                let status = entry.field.maintenance_status();
                VectorMaintenanceStatus {
                    field_name: entry.path.clone(),
                    tombstone_ratio: status.tombstone_ratio,
                    graph_count: status.graph_count,
                    buffer_size: status.buffer_size,
                    building: status.building,
                    waiting_for_memory: status.waiting_for_memory,
                    loading_from_files: status.loading_from_files,
                    estimated_compact_ms: status.estimated_compact_ms,
                    estimated_optimize_ms: status.estimated_optimize_ms,
                }
            })
            .collect()
    }

    pub(crate) fn memory_bytes(&self) -> usize {
        self.fields
            .iter()
            .map(|entry| entry.field.memory_bytes())
            .sum()
    }
}
