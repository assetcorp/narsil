use std::sync::Arc;

use narsil::{ChangeFeed, ChangeSource, ChangesRequest};

use super::{ClusterNode, refuse_hidden_generation};
use crate::error::{ClusterError, ClusterResult, codes};

impl ClusterNode {
    pub fn feed_source(&self) -> Arc<dyn ChangeSource> {
        self.inner.device_sync.feed_source()
    }

    pub async fn follow_changes(
        &self,
        index_name: &str,
        request: &ChangesRequest,
    ) -> ClusterResult<ChangeFeed> {
        refuse_hidden_generation(index_name)?;
        let (source, name, request) = (self.feed_source(), index_name.to_string(), request.clone());
        tokio::task::spawn_blocking(move || {
            source.admit_changes(&name)?;
            ChangeFeed::follow(source, &name, &request)
        })
        .await
        .map_err(|_| {
            ClusterError::new(
                codes::INTERNAL_ERROR,
                "A change feed stopped opening before it finished",
            )
        })?
        .map_err(ClusterError::from)
    }
}
