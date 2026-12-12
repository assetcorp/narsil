use std::collections::BTreeMap;
use std::time::Duration;

use crate::{
    FacetResult, FacetSpec, GroupConfig, Hit, HybridConfig, QueryCoverage, QueryParams,
    QueryResult, RerankConfig, Result, SortField, Value,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum MultiSearchMode {
    #[default]
    Independent,
    Merged,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Ranking {
    #[default]
    Score,
    Rank,
}

#[derive(Debug, Clone, Default)]
pub struct MultiQuery {
    pub mode: Option<MultiSearchMode>,
    pub searches: Vec<SearchTarget>,
    pub merge: Option<MergeOptions>,
}

#[derive(Debug, Clone, Default)]
pub struct SearchTarget {
    pub index: String,
    pub query: QueryParams,
    pub field_map: Option<BTreeMap<String, String>>,
    pub weight: Option<f64>,
}

#[derive(Debug, Clone, Default)]
pub struct MergeOptions {
    pub ranking: Option<Ranking>,
    pub k: Option<u32>,
    pub sort: Option<Vec<SortField>>,
    pub facets: Option<Vec<(String, FacetSpec)>>,
    pub group: Option<GroupConfig>,
    pub hybrid: Option<HybridConfig>,
    pub rerank: Option<RerankConfig>,
    pub include_scores: Option<bool>,
    pub limit: Option<usize>,
    pub offset: Option<usize>,
    pub search_after: Option<String>,
    pub pinned: Option<Vec<IndexedPin>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IndexedPin {
    pub index: String,
    pub doc_id: String,
    pub position: usize,
}

#[derive(Debug)]
pub enum MultiResult {
    Independent(Vec<IndependentEntry>),
    Merged(MergedResult),
}

#[derive(Debug)]
pub struct IndependentEntry {
    pub index: String,
    pub result: Result<QueryResult>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct IndexedHit {
    pub index: String,
    pub hit: Hit,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct IndexedGroup {
    pub values: Vec<(String, Option<Value>)>,
    pub hits: Vec<IndexedHit>,
    pub reduced: Option<Value>,
    pub reducer_error: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct MergedResult {
    pub hits: Vec<IndexedHit>,
    pub count: u64,
    pub count_exact: bool,
    pub elapsed: Duration,
    pub cursor: Option<String>,
    pub facets: Option<Vec<(String, FacetResult)>>,
    pub groups: Option<Vec<IndexedGroup>>,
    pub analysis_stale: bool,
    pub coverage: QueryCoverage,
}
