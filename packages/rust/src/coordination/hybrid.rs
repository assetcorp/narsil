use std::collections::HashSet;
use std::ops::Range;

use crate::engine::query::constants::HYBRID_RESCORE_WINDOW;
use crate::engine::query::fusion::{
    Fusion, fixed_hybrid_depth, fuse, require_within_hybrid_depth, resolve_fusion,
};
use crate::engine::query::pagination::{PositionWindow, Positioned, page_by_position};
use crate::engine::{HybridConfig, HybridStrategy};
use crate::error::Result;
use crate::search::keyword::KeywordHit;

pub const HYBRID_VECTOR_RESCORE_WINDOW: usize = HYBRID_RESCORE_WINDOW;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct HybridFusion {
    pub strategy: HybridStrategy,
    pub k: f64,
    pub alpha: f64,
}

pub fn resolve_hybrid_fusion(hybrid: Option<&HybridConfig>) -> Result<HybridFusion> {
    let fusion = resolve_fusion(hybrid)?;
    Ok(HybridFusion {
        strategy: fusion.strategy,
        k: fusion.k,
        alpha: fusion.alpha,
    })
}

pub fn hybrid_depth(hybrid: Option<&HybridConfig>) -> Result<Option<usize>> {
    fixed_hybrid_depth(hybrid)
}

pub fn require_hybrid_page_within(cursor_depth: usize, offset: usize, depth: usize) -> Result<()> {
    require_within_hybrid_depth(cursor_depth, offset, depth)
}

fn hits_of(entries: &[(String, Option<f64>)]) -> Vec<KeywordHit> {
    entries
        .iter()
        .map(|(id, score)| KeywordHit {
            id: id.clone(),
            score: score.unwrap_or(0.0),
            components: None,
        })
        .collect()
}

pub fn fuse_hybrid_rankings(
    fusion: HybridFusion,
    text: &[(String, Option<f64>)],
    vector: &[(String, Option<f64>)],
) -> Result<Vec<(String, f64)>> {
    let fused = fuse(
        Fusion {
            strategy: fusion.strategy,
            k: fusion.k,
            alpha: fusion.alpha,
        },
        &hits_of(text),
        &hits_of(vector),
    )?;
    Ok(fused.into_iter().map(|hit| (hit.id, hit.score)).collect())
}

struct PlacedEntry<'a> {
    id: &'a str,
    score: Option<f64>,
}

impl Positioned for PlacedEntry<'_> {
    fn id(&self) -> &str {
        self.id
    }

    fn score(&self) -> Option<f64> {
        self.score
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PositionedPage {
    pub range: Range<usize>,
    pub cursor: Option<String>,
}

pub fn page_hybrid_by_position(
    placed: &[(String, Option<f64>)],
    organic: &[&str],
    start: usize,
    limit: usize,
    pinned_ids: Option<&HashSet<&str>>,
    binding: &str,
) -> PositionedPage {
    let entries: Vec<PlacedEntry<'_>> = placed
        .iter()
        .map(|(id, score)| PlacedEntry { id, score: *score })
        .collect();
    let page = page_by_position(
        &entries,
        organic,
        &PositionWindow {
            start,
            limit,
            pinned_ids,
            binding,
        },
    );
    PositionedPage {
        range: page.range,
        cursor: page.cursor,
    }
}
