use std::collections::BTreeMap;
use std::error::Error;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

use narsil::{EmbeddingAdapter, RerankAdapter};

use crate::tasks::TaskStore;

pub type BoxError = Box<dyn Error + Send + Sync>;

pub type BoxFuture<T> = Pin<Box<dyn Future<Output = T> + Send>>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RequestContext {
    pub method: String,
    pub path: String,
    pub headers: BTreeMap<String, String>,
    pub remote_address: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RequestDenial {
    pub status: u16,
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq)]
pub enum RequestDecision {
    Allow,
    AllowUntil(f64),
    Deny(RequestDenial),
}

pub trait RequestHook: Send + Sync + 'static {
    fn check(&self, context: RequestContext) -> BoxFuture<Result<RequestDecision, BoxError>>;
}

impl<F, Fut> RequestHook for F
where
    F: Fn(RequestContext) -> Fut + Send + Sync + 'static,
    Fut: Future<Output = Result<RequestDecision, BoxError>> + Send + 'static,
{
    fn check(&self, context: RequestContext) -> BoxFuture<Result<RequestDecision, BoxError>> {
        Box::pin(self(context))
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct QueryIdentity {
    pub person: Option<String>,
    pub group: Option<String>,
}

pub trait QueryIdentify: Send + Sync + 'static {
    fn identify(
        &self,
        context: RequestContext,
    ) -> BoxFuture<Result<Option<QueryIdentity>, BoxError>>;
}

impl<F, Fut> QueryIdentify for F
where
    F: Fn(RequestContext) -> Fut + Send + Sync + 'static,
    Fut: Future<Output = Result<Option<QueryIdentity>, BoxError>> + Send + 'static,
{
    fn identify(
        &self,
        context: RequestContext,
    ) -> BoxFuture<Result<Option<QueryIdentity>, BoxError>> {
        Box::pin(self(context))
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CorsOptions {
    pub origins: Option<Vec<String>>,
    pub methods: Option<Vec<String>>,
    pub headers: Option<Vec<String>>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct ServerLimits {
    pub max_body_bytes: Option<u64>,
    pub max_import_bytes: Option<u64>,
    pub max_restore_bytes: Option<u64>,
    pub max_line_bytes: Option<u64>,
    pub import_batch_size: Option<u64>,
    pub max_concurrent_requests: Option<u64>,
    pub max_body_bytes_in_flight_fraction: Option<f64>,
    pub max_result_window: Option<u64>,
    pub max_rerank_window: Option<u64>,
    pub max_fetch_documents: Option<u64>,
    pub max_import_errors: Option<u64>,
    pub max_task_page_size: Option<u64>,
    pub max_concurrent_tasks: Option<u64>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct BuildInfo {
    pub version: Option<String>,
    pub git_sha: Option<String>,
    pub dirty: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FeedOptions {
    pub window_bytes: Option<u64>,
    pub max_connections: Option<u64>,
    pub max_catch_ups: Option<u64>,
    pub max_buffered_bytes: Option<u64>,
}

#[derive(Clone, Default)]
pub struct ServerOptions {
    pub host: Option<String>,
    pub port: Option<u16>,
    pub accept_queue_length: Option<u32>,
    pub cors: Option<CorsOptions>,
    pub on_request: Option<Arc<dyn RequestHook>>,
    pub build: BuildInfo,
    pub embedding_adapters: BTreeMap<String, Arc<dyn EmbeddingAdapter>>,
    pub rerank_adapters: BTreeMap<String, Arc<dyn RerankAdapter>>,
    pub limits: ServerLimits,
    pub task_store: Option<Arc<dyn TaskStore>>,
    pub instance_id: Option<String>,
    pub allow_insecure: bool,
    pub allow_regex: Option<bool>,
    pub sync: Option<FeedOptions>,
    pub changes: Option<FeedOptions>,
    pub query_suggestions_identify: Option<Arc<dyn QueryIdentify>>,
}
