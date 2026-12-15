use std::time::Duration;

use crate::value::{Map, Value};

#[derive(Debug, Clone, Default, PartialEq)]
pub struct ScoreComponents {
    pub term_frequencies: Vec<(String, f64)>,
    pub field_lengths: Vec<(String, f64)>,
    pub idf: Vec<(String, f64)>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HighlightPosition {
    pub start: usize,
    pub end: usize,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct HighlightMatch {
    pub snippet: String,
    pub positions: Vec<HighlightPosition>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Hit {
    pub id: String,
    pub score: Option<f64>,
    pub document: Map,
    pub score_components: Option<ScoreComponents>,
    pub highlights: Option<Vec<(String, HighlightMatch)>>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct FacetResult {
    pub values: Vec<(String, u64)>,
    pub count: usize,
    pub error_bound: u64,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct GroupResult {
    pub values: Vec<(String, Option<Value>)>,
    pub hits: Vec<Hit>,
    pub reduced: Option<Value>,
    pub reducer_error: Option<String>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct QueryCoverage {
    pub total_partitions: usize,
    pub queried_partitions: usize,
    pub timed_out_partitions: usize,
    pub failed_partitions: usize,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct QueryResult {
    pub hits: Vec<Hit>,
    pub count: u64,
    pub count_exact: bool,
    pub elapsed: Duration,
    pub cursor: Option<String>,
    pub facets: Option<Vec<(String, FacetResult)>>,
    pub groups: Option<Vec<GroupResult>>,
    pub analysis_stale: bool,
    pub coverage: QueryCoverage,
}
