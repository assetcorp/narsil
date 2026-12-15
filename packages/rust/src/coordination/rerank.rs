use std::collections::HashSet;
use std::ops::Range;
use std::sync::Arc;

use crate::adapters::RerankAdapter;
use crate::engine::adapter_registry::AdapterRegistry;
use crate::engine::query::pagination::{PositionWindow, page_by_position};
use crate::engine::query::rerank::{
    first_stage_depth, placed_hits, reorder_by_rerank, rerank_query_text, rerank_text_of,
    resolve_rerank, score_documents,
};
use crate::engine::registration::register_rerank_in;
use crate::engine::rerank_settings::RerankSettings;
use crate::engine::{Hit, Pin, QueryParams};
use crate::error::{ErrorCode, NarsilError, Result};
use crate::schema::CompiledSchema;
use crate::value::{Map, Value};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CheckedRerank {
    pub adapter: String,
    pub fields: Vec<String>,
    pub query: String,
    pub window: usize,
}

pub fn check_rerank(
    params: &QueryParams,
    schema: &Value,
    hybrid_depth: Option<usize>,
    max_window: usize,
) -> Result<CheckedRerank> {
    let Some(rerank) = &params.rerank else {
        return Err(NarsilError::new(
            ErrorCode::RERANK_CONFIG_INVALID,
            "The query sets no rerank step",
        ));
    };
    let Value::Object(definition) = schema else {
        return Err(NarsilError::new(
            ErrorCode::CONFIG_INVALID,
            "An index schema must be an object",
        ));
    };
    let compiled = CompiledSchema::of(definition.clone())?;
    let plan = resolve_rerank(
        params,
        rerank,
        &compiled,
        hybrid_depth,
        max_window,
        rerank_query_text(params),
    )?;
    Ok(CheckedRerank {
        adapter: plan.adapter,
        fields: plan.fields,
        query: plan.query,
        window: plan.window,
    })
}

pub fn rerank_first_stage_depth(
    hybrid_depth: Option<usize>,
    window: usize,
    cursor_depth: usize,
    offset: usize,
    limit: usize,
) -> Result<usize> {
    first_stage_depth(hybrid_depth, window, cursor_depth, offset, limit)
}

pub fn rerank_text(document: &Map, fields: &[String]) -> String {
    rerank_text_of(document, fields)
}

pub struct RerankHost {
    registry: AdapterRegistry,
}

impl RerankHost {
    pub fn new(timeout_ms: Option<u64>, max_window: Option<usize>) -> Result<RerankHost> {
        let settings = RerankSettings::checked(timeout_ms, max_window)?;
        Ok(RerankHost {
            registry: AdapterRegistry::with_rerank(settings),
        })
    }

    pub fn register(&self, name: &str, adapter: Arc<dyn RerankAdapter>) -> Result<()> {
        register_rerank_in(&self.registry, name, adapter)
    }

    pub fn max_window(&self) -> usize {
        self.registry.rerank_settings().max_window
    }

    pub fn score(&self, adapter: &str, query: &str, documents: Vec<String>) -> Result<Vec<f64>> {
        score_documents(&self.registry, adapter, query, documents)
    }
}

pub fn reorder_hits_by_rerank(ranked: Vec<Hit>, window_size: usize, scores: &[f64]) -> Vec<Hit> {
    reorder_by_rerank(ranked, window_size, scores).hits
}

pub fn place_pinned_hits(hits: &[Hit], pins: Option<&[Pin]>) -> Result<Vec<Hit>> {
    placed_hits(hits, pins)
}

pub fn page_hits_by_position(
    placed: &[Hit],
    organic: &[&str],
    start: usize,
    limit: usize,
    pinned_ids: Option<&HashSet<&str>>,
    binding: &str,
) -> (Range<usize>, Option<String>) {
    let page = page_by_position(
        placed,
        organic,
        &PositionWindow {
            start,
            limit,
            pinned_ids,
            binding,
        },
    );
    (page.range, page.cursor)
}
