use crate::coordinator::etcd::CoordinatorRequestFigure;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum HealthStatus {
    Green,
    Yellow,
    Red,
}

impl HealthStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            HealthStatus::Green => "green",
            HealthStatus::Yellow => "yellow",
            HealthStatus::Red => "red",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct IndexHealth {
    pub index_name: String,
    pub status: HealthStatus,
    pub partition_count: f64,
    pub replication_factor: f64,
    pub partitions_without_primary: u64,
    pub under_replicated_partitions: u64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ClusterHealth {
    pub status: HealthStatus,
    pub indexes: Vec<IndexHealth>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReplicaLagFigure {
    pub index_name: String,
    pub partition_id: u32,
    pub replica: String,
    pub lag: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommitPointFigure {
    pub index_name: String,
    pub partition_id: u32,
    pub commit_point: u64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PartitionReplicationFigure {
    pub index_name: String,
    pub partition_id: u32,
    pub commit_point_floor: f64,
    pub in_sync_replicas: u64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ClusterMetrics {
    pub replication_lag: Vec<ReplicaLagFigure>,
    pub commit_points: Vec<CommitPointFigure>,
    pub partitions: Vec<PartitionReplicationFigure>,
    pub coordinator_requests: Vec<CoordinatorRequestFigure>,
}
