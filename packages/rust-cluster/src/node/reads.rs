use std::collections::BTreeMap;

use narsil::{
    DocumentProjection, IndexInfo, ListParams, ListResult, Map, SortField, SuggestParams,
    SuggestResult,
};

use super::handle::ClusterNode;
use crate::error::ClusterResult;
use crate::reads::{
    ClusterIndexStats, ClusterPartitionStats, count_cluster, list_cluster, list_indexes_cluster,
    partition_stats_cluster, read_cluster_documents, read_following_the_name, stats_cluster,
    suggest_cluster,
};

const DOCUMENT_PRESENCE: DocumentProjection = DocumentProjection::None;

impl ClusterNode {
    pub async fn get(&self, index_name: &str, document_id: &str) -> ClusterResult<Option<Map>> {
        self.get_with(index_name, document_id, None).await
    }

    pub async fn get_with(
        &self,
        index_name: &str,
        document_id: &str,
        projection: Option<&DocumentProjection>,
    ) -> ClusterResult<Option<Map>> {
        let ids = [document_id.to_string()];
        let mut found = self.get_multiple_with(index_name, &ids, projection).await?;
        Ok(found.remove(document_id))
    }

    pub async fn get_multiple(
        &self,
        index_name: &str,
        document_ids: &[String],
    ) -> ClusterResult<BTreeMap<String, Map>> {
        self.get_multiple_with(index_name, document_ids, None).await
    }

    pub async fn get_multiple_with(
        &self,
        index_name: &str,
        document_ids: &[String],
        projection: Option<&DocumentProjection>,
    ) -> ClusterResult<BTreeMap<String, Map>> {
        let reads = self.inner.reads()?;
        self.track(
            Some(index_name),
            read_following_the_name(
                &reads,
                index_name,
                |serving| {
                    let reads = &reads;
                    async move {
                        read_cluster_documents(reads, &serving, document_ids, projection).await
                    }
                },
                None,
            ),
        )
        .await
    }

    pub async fn has(&self, index_name: &str, document_id: &str) -> ClusterResult<bool> {
        Ok(self
            .get_with(index_name, document_id, Some(&DOCUMENT_PRESENCE))
            .await?
            .is_some())
    }

    pub async fn count_documents(&self, index_name: &str) -> ClusterResult<u64> {
        let reads = self.inner.reads()?;
        self.track(
            Some(index_name),
            read_following_the_name(
                &reads,
                index_name,
                |serving| {
                    let reads = &reads;
                    async move { count_cluster(reads, &serving).await }
                },
                None,
            ),
        )
        .await
    }

    pub async fn get_stats(&self, index_name: &str) -> ClusterResult<ClusterIndexStats> {
        let reads = self.inner.reads()?;
        self.track(
            Some(index_name),
            read_following_the_name(
                &reads,
                index_name,
                |serving| {
                    let reads = &reads;
                    async move { stats_cluster(reads, &serving).await }
                },
                None,
            ),
        )
        .await
    }

    pub async fn get_partition_stats(
        &self,
        index_name: &str,
    ) -> ClusterResult<Vec<ClusterPartitionStats>> {
        let reads = self.inner.reads()?;
        self.track(
            Some(index_name),
            read_following_the_name(
                &reads,
                index_name,
                |serving| {
                    let reads = &reads;
                    async move { partition_stats_cluster(reads, &serving).await }
                },
                None,
            ),
        )
        .await
    }

    pub async fn list_indexes(&self) -> ClusterResult<Vec<IndexInfo>> {
        let reads = self.inner.reads()?;
        self.track(None, list_indexes_cluster(&reads)).await
    }

    pub async fn list_documents(
        &self,
        index_name: &str,
        params: &ListParams,
    ) -> ClusterResult<ListResult> {
        self.list_documents_sorted(index_name, params, &[]).await
    }

    pub async fn list_documents_sorted(
        &self,
        index_name: &str,
        params: &ListParams,
        sort: &[SortField],
    ) -> ClusterResult<ListResult> {
        let reads = self.inner.reads()?;
        self.track(
            Some(index_name),
            read_following_the_name(
                &reads,
                index_name,
                |serving| {
                    let reads = &reads;
                    async move { list_cluster(reads, &serving, params, sort).await }
                },
                None,
            ),
        )
        .await
    }

    pub async fn suggest(
        &self,
        index_name: &str,
        params: &SuggestParams,
    ) -> ClusterResult<SuggestResult> {
        let reads = self.inner.reads()?;
        self.track(
            Some(index_name),
            read_following_the_name(
                &reads,
                index_name,
                |serving| {
                    let reads = &reads;
                    async move { suggest_cluster(reads, &serving, params).await }
                },
                None,
            ),
        )
        .await
    }
}
