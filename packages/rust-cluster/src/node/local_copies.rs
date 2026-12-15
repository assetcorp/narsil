use narsil::Map;

use super::handle::ClusterNode;
use super::member::{Phase, node_error};
use super::not_ready::not_ready;
use crate::controller::lock;
use crate::data::DataRole;
use crate::error::{ClusterResult, codes};

impl ClusterNode {
    fn joined_data_role(&self) -> ClusterResult<&DataRole> {
        let node_id = self.node_id();
        let Some(data) = &self.inner.data else {
            return Err(node_error(
                codes::CONFIG_INVALID,
                format!("Node '{node_id}' holds no data role, so it keeps no copy of any index"),
                node_id,
            ));
        };
        match *lock(&self.inner.phase) {
            Phase::Active => Ok(data),
            Phase::Idle | Phase::Joining => Err(not_ready(node_id)),
            Phase::Shutdown => Err(node_error(
                codes::NODE_NOT_JOINED,
                format!("Node '{node_id}' has been shut down"),
                node_id,
            )),
        }
    }

    pub async fn local_document(
        &self,
        index_name: &str,
        document_id: &str,
    ) -> ClusterResult<Option<Map>> {
        self.joined_data_role()?
            .document(index_name, document_id)
            .await
    }

    pub async fn drop_orphaned_copy(&self, index_name: &str) -> ClusterResult<()> {
        self.joined_data_role()?
            .drop_orphaned_copy(index_name)
            .await
    }
}
