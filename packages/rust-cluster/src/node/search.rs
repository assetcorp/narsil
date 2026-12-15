use narsil::partitions::QueryEmbeddings;
use narsil::{PreflightResult, QueryParams, QueryResult};
use std::sync::Arc;

use super::handle::ClusterNode;
use crate::error::ClusterResult;
use crate::reads::{preflight_cluster, prepare_embedding, query_cluster, read_following_the_name};

fn left_out_a_partition(answer: &QueryResult) -> bool {
    answer.coverage.total_partitions == 0
        || answer.coverage.queried_partitions < answer.coverage.total_partitions
}

impl ClusterNode {
    pub async fn query(
        &self,
        index_name: &str,
        params: &QueryParams,
    ) -> ClusterResult<QueryResult> {
        self.query_with_embeddings(index_name, params, &Arc::default())
            .await
    }

    pub(super) async fn query_with_embeddings(
        &self,
        index_name: &str,
        params: &QueryParams,
        cache: &Arc<QueryEmbeddings>,
    ) -> ClusterResult<QueryResult> {
        let reads = self.inner.reads()?;
        self.guard_shutdown()?;
        read_following_the_name(
            &reads,
            index_name,
            |serving| {
                let reads = &reads;
                async move {
                    let embedding = prepare_embedding(reads, &serving, params, cache).await?;
                    let tracked = params.rerank.is_none().then_some(index_name);
                    self.track(tracked, async {
                        let answer =
                            query_cluster(reads, &serving, params, index_name, embedding.as_ref())
                                .await?;
                        if let Some(embedding) = embedding {
                            embedding.check_current(reads, &serving).await?;
                        }
                        Ok(answer)
                    })
                    .await
                }
            },
            Some(left_out_a_partition),
        )
        .await
    }

    pub async fn preflight(
        &self,
        index_name: &str,
        params: &QueryParams,
    ) -> ClusterResult<PreflightResult> {
        let reads = self.inner.reads()?;
        let cache = &Arc::default();
        self.guard_shutdown()?;
        read_following_the_name(
            &reads,
            index_name,
            |serving| {
                let reads = &reads;
                async move {
                    let embedding = prepare_embedding(reads, &serving, params, cache).await?;
                    self.track(Some(index_name), async {
                        let answer = preflight_cluster(
                            reads,
                            &serving,
                            params,
                            index_name,
                            embedding.as_ref(),
                        )
                        .await?;
                        if let Some(embedding) = embedding {
                            embedding.check_current(reads, &serving).await?;
                        }
                        Ok(answer)
                    })
                    .await
                }
            },
            None,
        )
        .await
    }
}
