use std::fmt;
use std::sync::Arc;

use crate::config::{Bm25Params, Metric, ScoringMode};
use crate::value::{Map, Value};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SearchMode {
    Fulltext,
    Vector,
    Hybrid,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TermMatch {
    All,
    Any,
    AtLeast(u32),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SortDirection {
    Asc,
    Desc,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SortMode {
    Min,
    Max,
    Avg,
    Median,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SortField {
    pub field: String,
    pub direction: SortDirection,
    pub mode: Option<SortMode>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct FacetSpec {
    pub limit: Option<usize>,
    pub sort: Option<SortDirection>,
    pub ranges: Option<Vec<(f64, f64)>>,
}

pub type GroupReduce = Arc<dyn Fn(Value, &Map, f64) -> Result<Value, String> + Send + Sync>;

#[derive(Clone)]
pub struct GroupReducer {
    pub reducer: GroupReduce,
    pub initial_value: Arc<dyn Fn() -> Value + Send + Sync>,
}

impl fmt::Debug for GroupReducer {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("GroupReducer")
    }
}

#[derive(Debug, Clone, Default)]
pub struct GroupConfig {
    pub fields: Vec<String>,
    pub max_per_group: Option<usize>,
    pub limit: Option<usize>,
    pub reduce: Option<GroupReducer>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct HighlightConfig {
    pub fields: Vec<String>,
    pub pre_tag: Option<String>,
    pub post_tag: Option<String>,
    pub max_snippet_length: Option<usize>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pin {
    pub doc_id: String,
    pub position: usize,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub enum DocumentProjection {
    #[default]
    All,
    None,
    Fields {
        include: Option<Vec<String>>,
        exclude: Option<Vec<String>>,
        vectors: Option<bool>,
    },
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct VectorQuery {
    pub field: String,
    pub value: Option<Vec<f32>>,
    pub text: Option<String>,
    pub similarity: Option<f64>,
    pub metric: Option<Metric>,
    pub ef_search: Option<u32>,
    pub oversample: Option<f64>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub enum HybridStrategy {
    #[default]
    Rrf,
    Linear,
}

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct HybridConfig {
    pub strategy: Option<HybridStrategy>,
    pub k: Option<f64>,
    pub alpha: Option<f64>,
    pub depth: Option<usize>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct RerankConfig {
    pub adapter: String,
    pub fields: Vec<String>,
    pub query: Option<String>,
    pub window: Option<usize>,
}

#[derive(Debug, Clone, Default)]
pub struct QueryParams {
    pub term: Option<String>,
    pub fields: Option<Vec<String>>,
    pub filters: Option<Value>,
    pub boost: Option<Vec<(String, f64)>>,
    pub bm25: Option<Bm25Params>,
    pub scoring: Option<ScoringMode>,
    pub min_score: Option<f64>,
    pub term_match: Option<TermMatch>,
    pub tolerance: Option<u32>,
    pub prefix_length: Option<u32>,
    pub prefix: Option<bool>,
    pub partial_words: Option<bool>,
    pub exact: Option<bool>,
    pub facets: Option<Vec<(String, FacetSpec)>>,
    pub sort: Option<Vec<SortField>>,
    pub group: Option<GroupConfig>,
    pub limit: Option<usize>,
    pub offset: Option<usize>,
    pub search_after: Option<String>,
    pub highlight: Option<HighlightConfig>,
    pub pinned: Option<Vec<Pin>>,
    pub mode: Option<SearchMode>,
    pub vector: Option<VectorQuery>,
    pub hybrid: Option<HybridConfig>,
    pub rerank: Option<RerankConfig>,
    pub include_scores: Option<bool>,
    pub include_score_components: Option<bool>,
    pub document: Option<DocumentProjection>,
}
