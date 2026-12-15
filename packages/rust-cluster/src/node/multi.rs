use super::{ClusterNode, ClusterNodeConfig, DataNodeConfig};
use crate::constants::{MAX_MULTI_REQUESTS, MAX_MULTI_RESPONSE_BYTES};
use crate::error::{ClusterError, ClusterResult, codes};
use crate::reads::multi::{self, SearchSettings};
use narsil::partitions::{validate_multi_entry, validate_multi_request};
use narsil::{
    IndependentEntry, MergedResult, MultiQuery, MultiSearchMode, NarsilConfig, QueryResult,
};
use std::future::Future;
use std::sync::Arc;
use std::time::Instant;
use tokio::sync::Semaphore;

#[derive(Debug)]
pub enum ClusterMultiResult {
    Independent(Vec<ClusterIndependentEntry>),
    Merged(MergedResult),
}

#[derive(Debug)]
pub struct ClusterIndependentEntry {
    pub index: String,
    pub result: ClusterResult<QueryResult>,
}

pub(super) struct MultiSearch {
    gate: Arc<Semaphore>,
    pub(super) settings: Arc<SearchSettings>,
}

impl MultiSearch {
    pub(super) fn new(config: &ClusterNodeConfig) -> ClusterResult<Self> {
        let rerank = &config.rerank;
        let mut settings = config
            .data
            .as_ref()
            .cloned()
            .unwrap_or_else(|| DataNodeConfig::new(NarsilConfig::default()));
        settings.engine = NarsilConfig {
            languages: settings.engine.languages,
            pattern_work_cap: settings.engine.pattern_work_cap,
            analysis: settings.engine.analysis,
            rerank_timeout_ms: rerank.timeout_ms.or(settings.engine.rerank_timeout_ms),
            max_rerank_window: rerank.max_window.or(settings.engine.max_rerank_window),
            ..Default::default()
        };
        settings
            .embedding_adapters
            .extend(config.embedding_adapters.clone());
        settings.rerank_adapters.extend(rerank.adapters.clone());
        Ok(Self {
            gate: Arc::new(Semaphore::new(MAX_MULTI_REQUESTS)),
            settings: Arc::new(SearchSettings::new(settings)?),
        })
    }
}

impl ClusterNode {
    pub async fn register_vector_space(
        &self,
        index: &str,
        field: &str,
        space: &str,
    ) -> ClusterResult<()> {
        let reads = self.inner.reads()?;
        self.track(Some(index), async {
            multi::check_space(&reads, index, field, space).await
        })
        .await
    }

    pub async fn multi_query(&self, request: &MultiQuery) -> ClusterResult<ClusterMultiResult> {
        self.multi_query_with_access(request, || async { Ok(()) })
            .await
    }

    pub async fn multi_query_with_access<F, Fut>(
        &self,
        request: &MultiQuery,
        retry: F,
    ) -> ClusterResult<ClusterMultiResult>
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = ClusterResult<()>>,
    {
        let start = Instant::now();
        let reads = self.inner.reads()?;
        let permit = Arc::new(
            self.inner
                .multi
                .gate
                .clone()
                .try_acquire_owned()
                .map_err(|_| {
                    ClusterError::new(
                        codes::TOO_MANY_REQUESTS,
                        "Too many concurrent multi-search requests",
                    )
                })?,
        );
        validate_multi_request(request)?;
        if request.mode.unwrap_or_default() == MultiSearchMode::Independent {
            let mut entries = Vec::with_capacity(request.searches.len());
            let mut used = 0usize;
            let cache = Arc::default();
            for item in &request.searches {
                let result = match self
                    .query_with_embeddings(&item.index, &item.query, &cache)
                    .await
                {
                    Ok(value) => {
                        let entry = IndependentEntry {
                            index: item.index.clone(),
                            result: Ok(value),
                        };
                        validate_multi_entry(&entry, &mut used)?;
                        entry.result.map_err(ClusterError::from)
                    }
                    Err(error)
                        if matches!(
                            error.code(),
                            codes::SEARCH_WORK_CAP_EXCEEDED
                                | codes::TOO_MANY_REQUESTS
                                | "SEARCH_TOTAL_OVERFLOW"
                                | "SEARCH_RESPONSE_TOO_LARGE"
                        ) =>
                    {
                        return Err(error);
                    }
                    Err(error) => {
                        let bytes =
                            crate::memory::estimate_document_bytes(error.details()) as usize;
                        used = used.saturating_add(bytes).saturating_add(
                            error.message().len() + error.code().len() + item.index.len(),
                        );
                        if used > MAX_MULTI_RESPONSE_BYTES {
                            return Err(ClusterError::new(
                                "SEARCH_RESPONSE_TOO_LARGE",
                                "The response exceeds the multi-search byte limit",
                            ));
                        }
                        Err(error)
                    }
                };
                entries.push(ClusterIndependentEntry {
                    index: item.index.clone(),
                    result,
                });
            }
            return Ok(ClusterMultiResult::Independent(entries));
        }
        self.track(None, async {
            let mut result = multi::merged(&reads, request, retry, permit).await?;
            result.elapsed = start.elapsed();
            Ok(ClusterMultiResult::Merged(result))
        })
        .await
    }
}
