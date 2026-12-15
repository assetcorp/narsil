mod health;
mod metrics;
mod tables;
mod types;

pub use self::types::{
    ClusterHealth, ClusterMetrics, CommitPointFigure, HealthStatus, IndexHealth,
    PartitionReplicationFigure, ReplicaLagFigure,
};
use super::handle::ClusterNode;
use crate::constants::CONTROLLER_LEASE_KEY;
use crate::coordinator::NodeRegistration;
use crate::error::ClusterResult;

impl ClusterNode {
    pub async fn list_nodes(&self) -> ClusterResult<Vec<NodeRegistration>> {
        self.track(None, self.inner.coordinator().list_nodes())
            .await
    }

    pub async fn controller_node_id(&self) -> ClusterResult<Option<String>> {
        self.track(
            None,
            self.inner.coordinator().lease_holder(CONTROLLER_LEASE_KEY),
        )
        .await
    }

    pub async fn health(&self) -> ClusterResult<ClusterHealth> {
        self.track(None, health::read_cluster_health(self.inner.coordinator()))
            .await
    }

    pub async fn metrics(&self) -> ClusterResult<ClusterMetrics> {
        self.track(
            None,
            metrics::read_cluster_metrics(
                self.node_id(),
                self.inner.coordinator(),
                self.inner.data.as_ref(),
            ),
        )
        .await
    }
}
