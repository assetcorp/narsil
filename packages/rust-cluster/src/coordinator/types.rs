use narsil::{Map, Value};

use crate::constants::{DEFAULT_CAPACITY_CPU_CORES, DEFAULT_CAPACITY_MEMORY_BYTES};
use crate::error::{ClusterError, ClusterResult, codes};

#[derive(Debug, Clone, PartialEq)]
pub struct NodeCapacity {
    pub memory_bytes: f64,
    pub cpu_cores: f64,
    pub disk_bytes: Option<f64>,
}

impl Default for NodeCapacity {
    fn default() -> NodeCapacity {
        NodeCapacity {
            memory_bytes: DEFAULT_CAPACITY_MEMORY_BYTES as f64,
            cpu_cores: DEFAULT_CAPACITY_CPU_CORES as f64,
            disk_bytes: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct NodeRegistration {
    pub node_id: String,
    pub address: String,
    pub roles: Vec<String>,
    pub capacity: NodeCapacity,
    pub started_at: String,
    pub version: String,
    pub extra: Map,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PartitionState {
    Unassigned,
    Initialising,
    Active,
    Migrating,
    Decommissioning,
}

impl PartitionState {
    pub fn as_str(self) -> &'static str {
        match self {
            PartitionState::Unassigned => "UNASSIGNED",
            PartitionState::Initialising => "INITIALISING",
            PartitionState::Active => "ACTIVE",
            PartitionState::Migrating => "MIGRATING",
            PartitionState::Decommissioning => "DECOMMISSIONING",
        }
    }

    pub fn parse(text: &str) -> ClusterResult<PartitionState> {
        let states = [
            PartitionState::Unassigned,
            PartitionState::Initialising,
            PartitionState::Active,
            PartitionState::Migrating,
            PartitionState::Decommissioning,
        ];
        states
            .into_iter()
            .find(|state| state.as_str() == text)
            .ok_or_else(|| {
                ClusterError::new(
                    codes::CONFIG_INVALID,
                    format!("Unknown partition state '{text}'"),
                )
                .with_detail("state", Value::String(text.to_string()))
                .with_detail(
                    "validStates",
                    Value::Array(
                        states
                            .iter()
                            .map(|state| Value::String(state.as_str().to_string()))
                            .collect(),
                    ),
                )
            })
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct AllocationTable {
    pub index_name: String,
    pub version: f64,
    pub replication_factor: f64,
    pub assignments: Vec<(f64, Map)>,
    pub generation: Option<String>,
    pub index_uuid: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExpectedReplicaRegistration {
    pub node_id: String,
    pub started_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RegistrationLease {
    pub remaining_ms: f64,
    pub ttl_ms: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub enum NodeEvent {
    Joined(NodeRegistration),
    Left(String),
}

#[derive(Debug, Clone, PartialEq)]
pub enum SchemaEvent {
    Created { index_name: String, schema: Value },
    Dropped { index_name: String },
}

#[derive(Debug, Clone, PartialEq)]
pub struct IndexMetadataEvent {
    pub index_name: String,
    pub metadata: Option<Vec<u8>>,
}
