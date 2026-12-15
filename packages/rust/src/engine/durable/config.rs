use std::path::PathBuf;
use std::sync::Arc;

use crate::durability::constants::{
    DEFAULT_COMPACTION_THRESHOLD, DEFAULT_REWRITE_BYTES_PER_CHECKPOINT,
};
use crate::durability::persistence::PersistenceAdapter;
use crate::durability::store_config::{DurabilityMode as StoreMode, StoreConfig};
use crate::engine::query_suggestions::types::QuerySuggestionsConfig;
use crate::engine::workers::WorkerConfig;
use crate::engine::{AnalysisConfig, IdGenerator, IndexLifecycleConfig, MemoryConfig};
use crate::error::{ErrorCode, NarsilError, Result};
use crate::format::envelope::MAX_FILE_BYTES;
use crate::pattern::constants::{DEFAULT_PATTERN_WORK_CAP, MAX_PATTERN_WORK_CAP};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DurabilityTier {
    Wal,
    Snapshot,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DurabilityMode {
    Sync,
    Async,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct DurabilityConfig {
    pub tier: Option<DurabilityTier>,
    pub directory: Option<PathBuf>,
    pub mode: Option<DurabilityMode>,
    pub flush_interval_ms: Option<u64>,
    pub segment_max_bytes: Option<u64>,
    pub checkpoint_interval_ms: Option<u64>,
    pub checkpoint_mutation_threshold: Option<u64>,
    pub compaction_threshold: Option<u32>,
    pub rewrite_bytes_per_checkpoint: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct CheckpointLimits {
    pub(crate) compaction_threshold: u32,
    pub(crate) rewrite_bytes_per_checkpoint: u64,
}

impl Default for CheckpointLimits {
    fn default() -> CheckpointLimits {
        CheckpointLimits {
            compaction_threshold: DEFAULT_COMPACTION_THRESHOLD,
            rewrite_bytes_per_checkpoint: DEFAULT_REWRITE_BYTES_PER_CHECKPOINT,
        }
    }
}

#[derive(Clone, Default)]
pub struct NarsilConfig {
    pub durability: Option<DurabilityConfig>,
    pub persistence: Option<Arc<dyn PersistenceAdapter>>,
    pub pattern_work_cap: Option<u64>,
    pub workers: Option<WorkerConfig>,
    pub lifecycle: Option<IndexLifecycleConfig>,
    pub memory: Option<MemoryConfig>,
    pub analysis: Option<AnalysisConfig>,
    pub id_generator: Option<IdGenerator>,
    pub rerank_timeout_ms: Option<u64>,
    pub max_rerank_window: Option<usize>,
    pub query_suggestions: Option<QuerySuggestionsConfig>,
    pub languages: Option<Vec<String>>,
}

impl std::fmt::Debug for NarsilConfig {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("NarsilConfig")
            .field("durability", &self.durability)
            .field("persistence", &self.persistence.is_some())
            .field("pattern_work_cap", &self.pattern_work_cap)
            .field("workers", &self.workers)
            .field("lifecycle", &self.lifecycle)
            .field("memory", &self.memory)
            .field("analysis", &self.analysis)
            .field("id_generator", &self.id_generator.is_some())
            .field("rerank_timeout_ms", &self.rerank_timeout_ms)
            .field("max_rerank_window", &self.max_rerank_window)
            .field("query_suggestions", &self.query_suggestions)
            .field("languages", &self.languages)
            .finish()
    }
}

pub(crate) fn resolve_pattern_work_cap(config: &NarsilConfig) -> Result<i64> {
    let Some(cap) = config.pattern_work_cap else {
        return Ok(DEFAULT_PATTERN_WORK_CAP);
    };
    match i64::try_from(cap) {
        Ok(cap) if (1..=MAX_PATTERN_WORK_CAP).contains(&cap) => Ok(cap),
        _ => Err(config_error(format!(
            "The configuration sets \"patternWorkCap\" to {cap}, while the cap must be a whole number from 1 to {MAX_PATTERN_WORK_CAP}"
        ))
        .with_details([("setting", crate::value::Value::from("patternWorkCap"))])),
    }
}

pub(crate) struct LogTier {
    pub(crate) store: StoreConfig,
    pub(crate) limits: CheckpointLimits,
}

pub(crate) struct SnapshotTier {
    pub(crate) adapter: Arc<dyn PersistenceAdapter>,
    pub(crate) checkpoint_interval_ms: Option<u64>,
    pub(crate) checkpoint_mutation_threshold: Option<u64>,
    pub(crate) limits: CheckpointLimits,
}

fn limits_of(durability: &DurabilityConfig) -> CheckpointLimits {
    let defaults = CheckpointLimits::default();
    CheckpointLimits {
        compaction_threshold: durability
            .compaction_threshold
            .unwrap_or(defaults.compaction_threshold),
        rewrite_bytes_per_checkpoint: durability
            .rewrite_bytes_per_checkpoint
            .unwrap_or(defaults.rewrite_bytes_per_checkpoint),
    }
}

pub(crate) enum ResolvedTier {
    Log(LogTier),
    Snapshot(SnapshotTier),
}

fn config_error(message: String) -> NarsilError {
    NarsilError::new(ErrorCode::CONFIG_INVALID, message)
}

fn require_at_least(name: &str, value: Option<u64>, minimum: u64) -> Result<()> {
    match value {
        Some(value) if value < minimum => Err(config_error(format!(
            "durability.{name} must be a finite number of at least {minimum}, got {value}"
        ))),
        _ => Ok(()),
    }
}

fn require_valid(durability: &DurabilityConfig) -> Result<()> {
    require_at_least(
        "checkpointMutationThreshold",
        durability.checkpoint_mutation_threshold,
        1,
    )?;
    require_at_least("segmentMaxBytes", durability.segment_max_bytes, 1)?;
    if let Some(bytes) = durability.segment_max_bytes
        && bytes > MAX_FILE_BYTES
    {
        return Err(config_error(format!(
            "durability.segmentMaxBytes must be at most {MAX_FILE_BYTES}, the largest file that every implementation reads, got {bytes}"
        )));
    }
    require_at_least(
        "compactionThreshold",
        durability.compaction_threshold.map(u64::from),
        1,
    )?;
    require_at_least(
        "rewriteBytesPerCheckpoint",
        durability.rewrite_bytes_per_checkpoint,
        1,
    )?;
    if durability.tier != Some(DurabilityTier::Snapshot) {
        return Ok(());
    }
    let log_only = [
        ("directory", durability.directory.is_some()),
        ("mode", durability.mode.is_some()),
        ("flushIntervalMs", durability.flush_interval_ms.is_some()),
        ("segmentMaxBytes", durability.segment_max_bytes.is_some()),
        (
            "compactionThreshold",
            durability.compaction_threshold.is_some(),
        ),
    ];
    match log_only.iter().find(|(_, set)| *set) {
        Some((field, _)) => Err(config_error(format!(
            "durability.{field} applies to the write-ahead log tier only and cannot combine with durability.tier \"snapshot\""
        ))),
        None => Ok(()),
    }
}

fn usable_directory(directory: Option<&std::path::Path>) -> Option<PathBuf> {
    directory
        .filter(|path| !path.to_string_lossy().trim().is_empty())
        .map(PathBuf::from)
}

fn log_tier(durability: &DurabilityConfig, directory: PathBuf) -> LogTier {
    let mut store = StoreConfig::new(directory);
    if durability.mode == Some(DurabilityMode::Async) {
        store.mode = StoreMode::Async;
    }
    if let Some(interval) = durability.flush_interval_ms {
        store.flush_interval_ms = interval;
    }
    if let Some(bytes) = durability.segment_max_bytes {
        store.segment_max_bytes = bytes;
    }
    if let Some(interval) = durability.checkpoint_interval_ms {
        store.checkpoint_interval_ms = interval;
    }
    if let Some(threshold) = durability.checkpoint_mutation_threshold {
        store.checkpoint_mutation_threshold = threshold;
    }
    LogTier {
        store,
        limits: limits_of(durability),
    }
}

pub(crate) fn resolve_tier(config: &NarsilConfig) -> Result<Option<ResolvedTier>> {
    let adapter_directory = config
        .persistence
        .as_ref()
        .and_then(|adapter| usable_directory(adapter.directory()));
    let Some(durability) = &config.durability else {
        return Ok(config
            .persistence
            .as_ref()
            .map(|adapter| match &adapter_directory {
                Some(directory) => {
                    ResolvedTier::Log(log_tier(&DurabilityConfig::default(), directory.clone()))
                }
                None => ResolvedTier::Snapshot(SnapshotTier {
                    adapter: Arc::clone(adapter),
                    checkpoint_interval_ms: None,
                    checkpoint_mutation_threshold: None,
                    limits: CheckpointLimits::default(),
                }),
            }));
    };
    require_valid(durability)?;
    if durability.tier == Some(DurabilityTier::Snapshot) {
        let Some(adapter) = &config.persistence else {
            return Err(config_error(
                "Snapshot durability persists through a persistence adapter. Configure persistence, or remove durability.tier".to_string(),
            ));
        };
        return Ok(Some(ResolvedTier::Snapshot(SnapshotTier {
            adapter: Arc::clone(adapter),
            checkpoint_interval_ms: durability.checkpoint_interval_ms,
            checkpoint_mutation_threshold: durability.checkpoint_mutation_threshold,
            limits: limits_of(durability),
        })));
    }
    if let Some(directory) = usable_directory(durability.directory.as_deref()) {
        return Ok(Some(ResolvedTier::Log(log_tier(durability, directory))));
    }
    if let Some(directory) = adapter_directory {
        return Ok(Some(ResolvedTier::Log(log_tier(durability, directory))));
    }
    if config.persistence.is_some() {
        return Err(config_error(
            "WAL durability requires a filesystem directory, but the configured persistence adapter is not filesystem-backed. Use a filesystem persistence adapter or set durability.directory".to_string(),
        ));
    }
    Err(config_error(
        "Durability requires a directory. Set durability.directory explicitly, or configure a filesystem persistence adapter".to_string(),
    ))
}
