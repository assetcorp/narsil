use super::{ReadDeps, query_uuid, routable_allocation};
use crate::allocator::Table;
use crate::error::{ClusterError, ClusterResult, codes};
use narsil::QueryParams;
use narsil::partitions::QueryEmbeddings;
use std::sync::Arc;

pub(crate) struct PreparedEmbedding {
    pub(crate) index_uuid: String,
    pub(super) settings: super::projection::VectorReadSettings,
    pub(crate) vector: Vec<f32>,
}

impl PreparedEmbedding {
    pub(crate) fn check(&self, table: &Table) -> ClusterResult<()> {
        if table
            .index_uuid
            .as_ref()
            .is_some_and(|id| id != &self.index_uuid)
            || table.assignments.is_empty()
        {
            return Err(ClusterError::new(
                codes::INDEX_NOT_FOUND,
                "The index changed while embedding the query",
            )
            .with_detail("indexUuid", narsil::Value::from(self.index_uuid.as_str())));
        }
        Ok(())
    }

    pub(crate) async fn check_current(&self, deps: &ReadDeps, index: &str) -> ClusterResult<()> {
        if deps.view.holds_index(index, &self.index_uuid) {
            return Ok(());
        }
        let table = routable_allocation(deps, index).await?;
        self.check(&table)?;
        if table.index_uuid.is_none() && query_uuid(deps, &table).await? != self.index_uuid {
            return Err(
                ClusterError::new(codes::INDEX_NOT_FOUND, "The index no longer exists")
                    .with_detail("indexUuid", narsil::Value::from(self.index_uuid.as_str())),
            );
        }
        Ok(())
    }
}

pub(crate) async fn prepare_embedding(
    deps: &ReadDeps,
    index: &str,
    params: &QueryParams,
    cache: &Arc<QueryEmbeddings>,
) -> ClusterResult<Option<PreparedEmbedding>> {
    if params.vector.as_ref().is_none_or(|v| v.text.is_none()) {
        return Ok(None);
    }
    let mut table = routable_allocation(deps, index).await?;
    let index_uuid = query_uuid(deps, &table).await?;
    if table.index_uuid.is_none() {
        table.index_uuid = Some(index_uuid.clone());
    }
    let settings = deps.vector_reads.settings_of(index, &table).await?;
    let vector = settings
        .embed(&deps.placement.engine, params, cache)
        .await?;
    Ok(vector.map(|vector| PreparedEmbedding {
        index_uuid,
        vector,
        settings,
    }))
}
