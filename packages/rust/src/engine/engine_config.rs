use std::sync::Arc;

use super::durable::config::NarsilConfig;
use super::index_lifecycle::constants::DEFAULT_MAX_REOPEN_WAITERS;
use super::languages::LanguageList;
use super::memory::constants::{DEFAULT_BLOCK_WRITES_ABOVE, DEFAULT_RESUME_WRITES_BELOW};
use super::rerank_settings::RerankSettings;
use super::stale_review::StaleRebuild;
use crate::error::{ErrorCode, NarsilError, Result};
use crate::value::{MAX_SAFE_INTEGER, Value};

pub type IdGenerator = Arc<dyn Fn() -> String + Send + Sync>;

pub type StaleAnalysisListener = Arc<dyn Fn(&StaleAnalysis, StaleRebuild) + Send + Sync>;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct IndexLifecycleConfig {
    pub idle_timeout_ms: Option<u64>,
    pub max_open_indexes: Option<u64>,
    pub max_open_bytes: Option<u64>,
    pub max_reopen_waiters: Option<u64>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct MemoryConfig {
    pub block_writes_above: Option<f64>,
    pub resume_writes_below: Option<f64>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum AnalysisRebuildMode {
    #[default]
    Auto,
    Manual,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StaleAnalysis {
    pub index_name: String,
    pub language: String,
    pub stored_revision: Option<String>,
    pub current_revision: String,
    pub document_count: u64,
}

#[derive(Clone, Default)]
pub struct AnalysisConfig {
    pub rebuild: Option<AnalysisRebuildMode>,
    pub on_stale_analysis: Option<StaleAnalysisListener>,
}

impl std::fmt::Debug for AnalysisConfig {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("AnalysisConfig")
            .field("rebuild", &self.rebuild)
            .field("on_stale_analysis", &self.on_stale_analysis.is_some())
            .finish()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct LifecycleLimits {
    pub(crate) idle_timeout_ms: Option<u64>,
    pub(crate) max_open_indexes: Option<u64>,
    pub(crate) max_open_bytes: Option<u64>,
    pub(crate) max_reopen_waiters: usize,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct MemoryFractions {
    pub(crate) block: f64,
    pub(crate) resume: f64,
}

pub(crate) struct EngineSettings {
    pub(crate) id_generator: Option<IdGenerator>,
    pub(crate) rebuild_mode: AnalysisRebuildMode,
    pub(crate) on_stale_analysis: Option<StaleAnalysisListener>,
    pub(crate) lifecycle: Option<LifecycleLimits>,
    pub(crate) memory: MemoryFractions,
    pub(crate) rerank: RerankSettings,
    pub(crate) languages: LanguageList,
}

impl Default for EngineSettings {
    fn default() -> EngineSettings {
        EngineSettings {
            id_generator: None,
            rebuild_mode: AnalysisRebuildMode::Auto,
            on_stale_analysis: None,
            lifecycle: None,
            memory: MemoryFractions {
                block: DEFAULT_BLOCK_WRITES_ABOVE,
                resume: DEFAULT_RESUME_WRITES_BELOW,
            },
            rerank: RerankSettings::default(),
            languages: LanguageList::default(),
        }
    }
}

fn config_invalid(message: String) -> NarsilError {
    NarsilError::new(ErrorCode::CONFIG_INVALID, message)
}

fn positive_limit(name: &str, value: Option<u64>) -> Result<Option<u64>> {
    match value {
        Some(value) if value == 0 || value > MAX_SAFE_INTEGER => Err(config_invalid(format!(
            "lifecycle.{name} must be a positive safe integer"
        ))
        .with_details([
            ("field", Value::from(format!("lifecycle.{name}"))),
            ("value", Value::from(value)),
        ])),
        _ => Ok(value),
    }
}

fn lifecycle_limits(config: &IndexLifecycleConfig) -> Result<LifecycleLimits> {
    let idle_timeout_ms = positive_limit("idleTimeoutMs", config.idle_timeout_ms)?;
    let max_open_indexes = positive_limit("maxOpenIndexes", config.max_open_indexes)?;
    let max_open_bytes = positive_limit("maxOpenBytes", config.max_open_bytes)?;
    let waiters = match config.max_reopen_waiters {
        Some(value) if value > MAX_SAFE_INTEGER => {
            return Err(config_invalid(
                "lifecycle.maxReopenWaiters must be a non-negative safe integer".to_string(),
            )
            .with_details([
                ("field", Value::from("lifecycle.maxReopenWaiters")),
                ("value", Value::from(value)),
            ]));
        }
        Some(value) => usize::try_from(value).unwrap_or(usize::MAX),
        None => DEFAULT_MAX_REOPEN_WAITERS,
    };
    Ok(LifecycleLimits {
        idle_timeout_ms,
        max_open_indexes,
        max_open_bytes,
        max_reopen_waiters: waiters,
    })
}

fn require_fraction(name: &str, value: Option<f64>) -> Result<()> {
    match value {
        Some(value) if !(value.is_finite() && value > 0.0 && value <= 1.0) => Err(config_invalid(
            format!("memory.{name} must be a number above 0 and at most 1"),
        )
        .with_details([(name, Value::Number(value))])),
        _ => Ok(()),
    }
}

fn memory_fractions(config: Option<&MemoryConfig>) -> Result<MemoryFractions> {
    let Some(config) = config else {
        return Ok(EngineSettings::default().memory);
    };
    require_fraction("blockWritesAbove", config.block_writes_above)?;
    require_fraction("resumeWritesBelow", config.resume_writes_below)?;
    let block = config
        .block_writes_above
        .unwrap_or(DEFAULT_BLOCK_WRITES_ABOVE);
    let resume = config
        .resume_writes_below
        .unwrap_or(DEFAULT_RESUME_WRITES_BELOW);
    if resume >= block {
        return Err(config_invalid(format!(
            "memory.resumeWritesBelow ({resume}) must lie below blockWritesAbove ({block})"
        ))
        .with_details([
            ("blockWritesAbove", Value::Number(block)),
            ("resumeWritesBelow", Value::Number(resume)),
        ]));
    }
    Ok(MemoryFractions { block, resume })
}

pub(crate) fn engine_settings(config: &NarsilConfig) -> Result<EngineSettings> {
    let rerank = RerankSettings::checked(config.rerank_timeout_ms, config.max_rerank_window)?;
    let lifecycle = config
        .lifecycle
        .as_ref()
        .map(lifecycle_limits)
        .transpose()?;
    let memory = memory_fractions(config.memory.as_ref())?;
    let analysis = config.analysis.clone().unwrap_or_default();
    let languages = LanguageList::checked(config.languages.as_deref())?;
    Ok(EngineSettings {
        id_generator: config.id_generator.clone(),
        rebuild_mode: analysis.rebuild.unwrap_or_default(),
        on_stale_analysis: analysis.on_stale_analysis,
        lifecycle,
        memory,
        rerank,
        languages,
    })
}
