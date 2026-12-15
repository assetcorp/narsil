use std::sync::Arc;

use narsil::RerankAdapter;

use super::handle::ClusterNode;
use crate::error::ClusterResult;

impl ClusterNode {
    pub fn register_rerank_adapter(
        &self,
        name: &str,
        adapter: Arc<dyn RerankAdapter>,
    ) -> ClusterResult<()> {
        self.inner.rerank.register(name, adapter.clone())?;
        self.inner
            .multi
            .settings
            .engine
            .register_rerank_adapter(name, adapter)?;
        Ok(())
    }

    pub fn max_rerank_window(&self) -> usize {
        self.inner.rerank.max_window()
    }
}
