mod bm25;
mod clear;
mod rebuild;
mod synonym_apply;
mod synonyms;

use narsil::{IndexInfo, MemoryStats, Narsil};

use super::handle::ClusterNode;
use crate::error::ClusterResult;
use crate::reads::serving_name;

#[derive(Debug, Clone)]
pub struct LocalMemoryStats {
    pub stats: MemoryStats,
    pub indexes: Vec<IndexInfo>,
}

#[derive(Debug, Clone, Copy)]
enum LocalAction {
    Checkpoint,
    Open,
    Close,
    Clear,
}

fn act_on_empty_engine(action: LocalAction, index_name: &str) -> ClusterResult<()> {
    let engine = Narsil::new();
    match action {
        LocalAction::Checkpoint => engine.checkpoint(index_name)?,
        LocalAction::Open => engine.open_index(index_name)?,
        LocalAction::Close => engine.close_index(index_name)?,
        LocalAction::Clear => engine.clear(index_name)?,
    }
    Ok(())
}

impl ClusterNode {
    async fn act_locally(&self, action: LocalAction, index_name: &str) -> ClusterResult<()> {
        let Some(data) = &self.inner.data else {
            return act_on_empty_engine(action, index_name);
        };
        match action {
            LocalAction::Checkpoint => data.checkpoint_local(index_name).await,
            LocalAction::Open => data.open_local(index_name).await,
            LocalAction::Close => data.close_local(index_name).await,
            LocalAction::Clear => data.clear_local(index_name).await,
        }
    }

    async fn act_on_serving_copy(
        &self,
        action: LocalAction,
        index_name: &str,
    ) -> ClusterResult<()> {
        let reads = self.inner.reads()?;
        let serving = serving_name(&reads, index_name).await?;
        self.act_locally(action, &serving).await
    }

    pub async fn local_memory_stats(&self) -> ClusterResult<LocalMemoryStats> {
        self.track(None, async {
            let (stats, indexes) = match &self.inner.data {
                Some(data) => data.local_memory().await?,
                None => {
                    let engine = Narsil::new();
                    (engine.get_memory_stats(), engine.list_indexes())
                }
            };
            Ok(LocalMemoryStats { stats, indexes })
        })
        .await
    }

    pub async fn checkpoint(&self, index_name: &str) -> ClusterResult<()> {
        self.track(
            Some(index_name),
            self.act_on_serving_copy(LocalAction::Checkpoint, index_name),
        )
        .await
    }

    pub async fn open_index(&self, index_name: &str) -> ClusterResult<()> {
        self.track(
            Some(index_name),
            self.act_on_serving_copy(LocalAction::Open, index_name),
        )
        .await
    }

    pub async fn close_index(&self, index_name: &str) -> ClusterResult<()> {
        self.transition_index(
            index_name,
            self.act_on_serving_copy(LocalAction::Close, index_name),
        )
        .await
    }
}
