use std::sync::atomic::Ordering;

use super::handle::ClusterNode;
use super::member::Phase;
use crate::controller::lock;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NodeReadiness {
    Starting,
    Joining,
    Serving,
    Leaving,
}

impl NodeReadiness {
    pub fn as_str(self) -> &'static str {
        match self {
            NodeReadiness::Starting => "STARTING",
            NodeReadiness::Joining => "JOINING",
            NodeReadiness::Serving => "SERVING",
            NodeReadiness::Leaving => "LEAVING",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NodeInfo {
    pub node_id: String,
    pub roles: Vec<String>,
    pub status: &'static str,
}

impl ClusterNode {
    pub fn info(&self) -> NodeInfo {
        let status = match *lock(&self.inner.phase) {
            Phase::Idle => "stopped",
            Phase::Joining => "joining",
            Phase::Active => "active",
            Phase::Shutdown => "shutdown",
        };
        NodeInfo {
            node_id: self.node_id().to_string(),
            roles: self.inner.registration.roles.clone(),
            status,
        }
    }

    pub async fn readiness(&self) -> NodeReadiness {
        let phase = *lock(&self.inner.phase);
        if *self.inner.stopping.borrow() || phase == Phase::Shutdown {
            return NodeReadiness::Leaving;
        }
        if !self.inner.registered.load(Ordering::Acquire) {
            return NodeReadiness::Starting;
        }
        if phase != Phase::Active || !self.inner.joined.load(Ordering::Acquire) {
            return NodeReadiness::Joining;
        }
        let unserved = match &self.inner.data {
            Some(data) => data.unserved_partition_count().await,
            None => 0,
        };
        if unserved > 0 {
            NodeReadiness::Joining
        } else {
            NodeReadiness::Serving
        }
    }
}
