pub(crate) mod adapter_registry;
mod analysis_change;
mod background_thread;
mod callback_scope;
pub(crate) mod change_capture;
pub(crate) mod changes;
mod clear;
mod constants;
mod documents;
pub(crate) mod durable;
mod engine_config;
pub(crate) mod event_hold;
pub(crate) mod events;
mod export;
mod fold_marks;
mod held_analysis;
mod hooked;
mod ids;
pub(crate) mod index;
pub(crate) mod index_lifecycle;
mod languages;
pub(crate) mod layout;
mod lifecycle;
mod listing_order;
mod maintenance;
pub(crate) mod memory;
mod name_turns;
pub(crate) mod plugins;
mod portability;
pub(crate) mod query;
pub(crate) mod query_suggestions;
mod reads;
mod rebalance;
pub(crate) mod registration;
pub(crate) mod replication;
pub(crate) mod rerank_settings;
mod restore;
mod segments;
mod settings;
mod shutdown;
mod shutdown_gate;
mod stale_review;
mod stats;
mod suggest;
pub(crate) mod sync;
mod synonyms;
pub(crate) mod vectors;
mod wait;
pub(crate) mod workers;
pub(crate) mod writes;

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, RwLock, RwLockReadGuard, RwLockWriteGuard, Weak};

use crate::analysis::AnalysisRegistry;
use crate::config::IndexConfig;
use crate::error::{Result, index_not_found, instance_shut_down};
use crate::pattern::SearchLimits;
use crate::pattern::constants::DEFAULT_PATTERN_WORK_CAP;
use adapter_registry::AdapterRegistry;
pub use change_capture::{
    Change, ChangeFeed, ChangeFeedStop, ChangeGroup, ChangePosition, ChangeType, ChangesEvent,
    ChangesRequest, ChangesSetting, ChangesStatus, ChangesSubscribed, ResyncReason,
};
pub use changes::analysis::{AnalysisChange, AnalysisSetting};
use durable::Durable;
pub use durable::config::{DurabilityConfig, DurabilityMode, DurabilityTier, NarsilConfig};
use durable::config::{ResolvedTier, resolve_pattern_work_cap, resolve_tier};
pub use engine_config::{
    AnalysisConfig, AnalysisRebuildMode, IdGenerator, IndexLifecycleConfig, MemoryConfig,
    StaleAnalysis, StaleAnalysisListener,
};
use engine_config::{EngineSettings, engine_settings};
pub use events::{EarlierLayout, FeedChange, ListenerId, NarsilEvent, NarsilEventKind, WorkStatus};
pub use export::{DocumentImportResult, ImportRefusal};
pub use held_analysis::{HeldAnalysisChanges, PendingAnalysisChange};
use index::IndexState;
pub use index_lifecycle::IndexResidencyState;
pub use memory::{ParseKind, ParseShortfall};
use name_turns::NameTurns;
pub use plugins::Plugin;
pub use portability::SnapshotOptions;
pub use query::confined::{PartitionQuery, SuppliedStatistics};
pub use query::listing::{ListParams, ListResult, ListedDocument};
pub use query::params::{
    DocumentProjection, FacetSpec, GroupConfig, GroupReduce, GroupReducer, HighlightConfig,
    HybridConfig, HybridStrategy, Pin, QueryParams, RerankConfig, SearchMode, SortDirection,
    SortField, SortMode, TermMatch, VectorQuery,
};
pub use query::partition_stats::{PartitionStatistics, StatsExpansion};
pub use query::preflight::PreflightResult;
pub use query::results::{
    FacetResult, GroupResult, HighlightMatch, HighlightPosition, Hit, QueryCoverage, QueryResult,
    ScoreComponents,
};
pub use query_suggestions::{
    ManualQuerySuggestion, QuerySuggestionPreviewEntry, QuerySuggestions, QuerySuggestionsBuild,
    QuerySuggestionsBuildPhase, QuerySuggestionsBuildStatus, QuerySuggestionsBuildTrigger,
    QuerySuggestionsConfig, QuerySuggestionsPreview, QuerySuggestionsSetting,
    QuerySuggestionsSource, QuerySuggestionsStatus, QuerySuggestionsWarningReason,
    RecordQueryOutcome, RecordQueryResult, RecordedQuery,
};
pub use reads::IndexInfo;
use shutdown_gate::{Admission, ShutdownGate, shut_down_before_publication};
pub use stale_review::StaleRebuild;
pub use stats::{IndexStats, MemoryStats, PartitionStats};
pub use suggest::{SuggestParams, SuggestResult, SuggestedTerm};
pub use sync::engine_source::EngineFeedSource;
pub use sync::feed::{SyncBounds, SyncCursor, SyncEntry, SyncFeedState, SyncRead};
pub use sync::snapshot::SyncSnapshot;
pub use sync::source::{
    BoundsFreshness, ChangeSource, ChangesIndexState, DocumentTest, FeedSource, FeedSourceChange,
    FeedSourceListener, FeedSubscription,
};
pub use sync::{SyncSetting, SyncStatus};
pub use vectors::VectorMaintenanceStatus;
pub use wait::WriteOptions;
pub use workers::{MainCopyQueries, WorkerConfig};
pub use writes::{BatchFailure, BatchResult};

pub(crate) struct EngineInner {
    indexes: RwLock<BTreeMap<String, Arc<IndexState>>>,
    shutdown_gate: ShutdownGate,
    pub(crate) names: NameTurns,
    pub(crate) analysis: AnalysisRegistry,
    pub(crate) adapters: Arc<AdapterRegistry>,
    pub(crate) durable: Option<Durable>,
    pub(crate) events: events::EventBus,
    pub(crate) plugins: plugins::PluginRegistry,
    pub(crate) search_limits: SearchLimits,
    pub(crate) settings: EngineSettings,
    pub(crate) lifecycle: index_lifecycle::IndexLifecycle,
    pub(crate) listing: listing_order::ListingOrder,
    pub(crate) memory: memory::MemoryGuard,
    pub(crate) rebuild_queue: stale_review::RebuildQueue,
    pub(crate) self_ref: Weak<EngineInner>,
    pub(crate) suggestions: query_suggestions::runtime::SuggestionsRuntime,
    multi: query::multi::State,
    shut_down: AtomicBool,
}

impl EngineInner {
    pub(crate) fn guard_shutdown(&self) -> Result<()> {
        if self.shut_down.load(Ordering::Acquire) {
            return Err(instance_shut_down());
        }
        Ok(())
    }

    pub(crate) fn admit_publication(&self) -> Result<Admission<'_>> {
        let admitted = self
            .shutdown_gate
            .admit()
            .ok_or_else(shut_down_before_publication)?;
        self.guard_shutdown()?;
        Ok(admitted)
    }

    pub(crate) fn durable(&self) -> bool {
        self.durable.is_some()
    }

    pub(crate) fn filesystem_durability(&self) -> bool {
        self.durable.as_ref().is_some_and(Durable::holds_directory)
    }

    pub(crate) fn index_list(&self) -> Vec<Arc<IndexState>> {
        self.indexes().values().cloned().collect()
    }

    fn after_write(&self, index: &IndexState) {
        if let Some(durable) = &self.durable {
            durable.after_write(index);
        }
    }

    fn indexes(&self) -> RwLockReadGuard<'_, BTreeMap<String, Arc<IndexState>>> {
        self.indexes
            .read()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub(crate) fn indexes_mut(&self) -> RwLockWriteGuard<'_, BTreeMap<String, Arc<IndexState>>> {
        self.indexes
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub(crate) fn index(&self, name: &str) -> Result<Arc<IndexState>> {
        self.indexes()
            .get(name)
            .cloned()
            .ok_or_else(|| index_not_found(name))
    }

    pub(crate) fn open_index_named(&self, name: &str) -> Option<Arc<IndexState>> {
        self.indexes().get(name).cloned()
    }

    pub(crate) fn open_index(&self, name: &str) -> Result<Arc<IndexState>> {
        self.guard_shutdown()?;
        self.reach_index(name)
    }

    pub(crate) fn next_document_id(&self) -> Result<String> {
        match &self.settings.id_generator {
            Some(generator) => ids::generated_id(generator),
            None => ids::generate_id(),
        }
    }
}

pub struct Narsil {
    inner: Arc<EngineInner>,
}

impl Default for Narsil {
    fn default() -> Narsil {
        Narsil::new()
    }
}

impl Narsil {
    pub fn new() -> Narsil {
        Narsil::with_durability(
            None,
            DEFAULT_PATTERN_WORK_CAP,
            EngineSettings::default(),
            None,
        )
    }

    fn with_durability(
        durable: Option<Durable>,
        pattern_work_cap: i64,
        settings: EngineSettings,
        scrambler: Option<query_suggestions::scramble::Scrambler>,
    ) -> Narsil {
        Narsil {
            inner: Arc::new_cyclic(|self_ref| EngineInner {
                indexes: RwLock::new(BTreeMap::new()),
                shutdown_gate: ShutdownGate::default(),
                names: NameTurns::default(),
                analysis: AnalysisRegistry::default(),
                adapters: Arc::new(AdapterRegistry::with_rerank(settings.rerank)),
                durable,
                events: events::EventBus::default(),
                plugins: plugins::PluginRegistry::default(),
                search_limits: SearchLimits::new(pattern_work_cap),
                lifecycle: index_lifecycle::IndexLifecycle::new(settings.lifecycle),
                listing: listing_order::ListingOrder::default(),
                memory: memory::MemoryGuard::new(settings.memory),
                rebuild_queue: stale_review::RebuildQueue::default(),
                settings,
                self_ref: self_ref.clone(),
                suggestions: query_suggestions::runtime::SuggestionsRuntime::new(scrambler),
                multi: query::multi::State::default(),
                shut_down: AtomicBool::new(false),
            }),
        }
    }

    fn recover_stored(&self) -> Result<()> {
        let engine = &self.inner;
        if let Some(durable) = &engine.durable {
            let recovered = match engine.lifecycle.limits {
                Some(_) => durable.recover_closed(engine),
                None => durable.recover(engine),
            };
            if let Err(error) = recovered {
                let _ = durable.close();
                return Err(error);
            }
            listing_order::place_recovered(engine);
        }
        analysis_change::resume_interrupted_changes(engine);
        stale_review::review_stale(engine, engine.index_list());
        engine.lifecycle.sweeper.start(engine);
        Ok(())
    }

    pub fn open(config: NarsilConfig) -> Result<Narsil> {
        Narsil::open_with(config, |_| Ok(()))
    }

    pub fn open_with(
        config: NarsilConfig,
        register: impl FnOnce(&Narsil) -> Result<()>,
    ) -> Result<Narsil> {
        workers::validate_workers(
            config.workers.as_ref(),
            config
                .lifecycle
                .as_ref()
                .and_then(|lifecycle| lifecycle.idle_timeout_ms),
        )?;
        let pattern_work_cap = resolve_pattern_work_cap(&config)?;
        let settings = engine_settings(&config)?;
        let scrambler = config
            .query_suggestions
            .as_ref()
            .map(|suggestions| query_suggestions::scramble::Scrambler::new(&suggestions.key))
            .transpose()?;
        let durable = match resolve_tier(&config)? {
            None => None,
            Some(ResolvedTier::Log(tier)) => Some(Durable::open_log(tier)?),
            Some(ResolvedTier::Snapshot(tier)) => Some(Durable::open_snapshot(tier)?),
        };
        let engine = Narsil::with_durability(durable, pattern_work_cap, settings, scrambler);
        register(&engine)?;
        engine.recover_stored()?;
        let owner: Arc<dyn query_suggestions::host::SuggestionsOwner> = engine.inner.clone();
        engine.inner.suggestions.start(&owner);
        Ok(engine)
    }

    pub fn create_index(&self, name: &str, config: IndexConfig) -> Result<()> {
        lifecycle::create_index(&self.inner, name, config)
    }

    pub fn drop_index(&self, name: &str) -> Result<()> {
        lifecycle::drop_index(&self.inner, name)
    }

    pub fn list_indexes(&self) -> Vec<IndexInfo> {
        reads::list_indexes(&self.inner)
    }
}
