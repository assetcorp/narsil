use super::{ReadDeps, query_uuid, routable_allocation};
use crate::allocator::Table;
use crate::error::{ClusterError, ClusterResult, codes};
use narsil::QueryParams;
use narsil::partitions::QueryEmbeddings;
use std::sync::Arc;

pub(super) fn replaced_index(uuid: &str) -> ClusterError {
    ClusterError::new(
        codes::INDEX_NOT_FOUND,
        "The index changed during the search",
    )
    .with_detail("indexUuid", narsil::Value::from(uuid))
}

pub(super) async fn require_current_index(
    deps: &ReadDeps,
    name: &str,
    uuid: &str,
) -> ClusterResult<()> {
    let table = deps
        .view
        .read_live(name)
        .await?
        .ok_or_else(|| replaced_index(uuid))?;
    if table.assignments.is_empty() || query_uuid(deps, &table).await? != uuid {
        return Err(replaced_index(uuid));
    }
    Ok(())
}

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
            return Err(replaced_index(&self.index_uuid));
        }
        Ok(())
    }

    pub(crate) async fn check_current(&self, deps: &ReadDeps, index: &str) -> ClusterResult<()> {
        if deps.view.holds_index(index, &self.index_uuid) {
            return Ok(());
        }
        require_current_index(deps, index, &self.index_uuid).await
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
