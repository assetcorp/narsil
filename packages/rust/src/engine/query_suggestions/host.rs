use std::collections::BTreeMap;
use std::sync::{Arc, Mutex, MutexGuard};

use super::build_record::BuildRecord;
use super::runtime::SuggestionsRuntime;
use super::stored_state::SuggestionState;
use super::types::{QuerySuggestionsSource, QuerySuggestionsWarningReason};
use crate::durability::checkpoint_store::CheckpointStore;
use crate::durability::platform::now_ms;
use crate::engine::EngineInner;
use crate::engine::changes::analysis::AnalysisChange;
use crate::engine::events::NarsilEvent;
use crate::engine::index::IndexState;
use crate::engine::index_lifecycle::HeldIndex;
use crate::engine::query::listing::{ListParams, ListResult};
use crate::engine::query::params::QueryParams;
use crate::engine::query::preflight::PreflightResult;
use crate::engine::sync::sync_is_on;
use crate::engine::writes::BatchResult;
use crate::error::{NarsilError, Result};
use crate::value::Map;

pub(crate) struct OpenIndexView<'a> {
    pub(crate) index: &'a IndexState,
    pub(crate) has_sync: bool,
}

pub struct HistoryFilesRef<'a> {
    store: &'a dyn CheckpointStore,
}

impl<'a> HistoryFilesRef<'a> {
    pub(crate) fn new(store: &'a dyn CheckpointStore) -> HistoryFilesRef<'a> {
        HistoryFilesRef { store }
    }

    pub(crate) fn store(&self) -> &'a dyn CheckpointStore {
        self.store
    }
}

pub struct IndexView {
    pub state: Arc<SuggestionState>,
    pub schema: Map,
    pub language: String,
    pub index_uuid: Option<String>,
    pub has_sync: bool,
}

pub enum RemoteFile {
    File {
        node_id: String,
        key: String,
        bytes: Vec<u8>,
    },
    Silent {
        node_id: String,
    },
}

pub trait SuggestionsHost: Send + Sync {
    fn node_id(&self) -> &str;

    fn clustered(&self) -> bool;

    fn files(&self) -> HistoryFilesRef<'_>;

    fn state(&self, index_name: &str) -> Option<Arc<SuggestionState>>;

    fn require_state(&self, index_name: &str) -> Result<Arc<SuggestionState>>;

    fn view(&self, index_name: &str) -> Option<IndexView>;

    fn states(&self) -> BTreeMap<String, Arc<SuggestionState>>;

    fn index_uuid(&self, index_name: &str) -> Option<String>;

    fn language(&self, index_name: &str) -> Result<String>;

    fn update_state(
        &self,
        index_name: &str,
        change: &mut dyn FnMut(&SuggestionState) -> Result<SuggestionState>,
    ) -> Result<SuggestionState>;

    fn create_suggestions_index(
        &self,
        name: &str,
        source: &QuerySuggestionsSource,
        language: &str,
    ) -> Result<()>;

    fn remote_history(&self, index_name: &str) -> Box<dyn Iterator<Item = RemoteFile> + '_>;

    fn read_build_record(&self, index_name: &str) -> Option<BuildRecord>;

    fn write_build_record(&self, index_name: &str, record: &BuildRecord) -> Result<()>;

    fn may_build(&self) -> bool;

    fn emit(&self, event: NarsilEvent);

    fn preflight(&self, index_name: &str, params: &QueryParams) -> Result<PreflightResult>;

    fn list_documents(&self, index_name: &str, params: &ListParams) -> Result<ListResult>;

    fn insert_batch(&self, index_name: &str, documents: Vec<Map>) -> Result<BatchResult>;

    fn update_batch(&self, index_name: &str, updates: Vec<(String, Map)>) -> Result<BatchResult>;

    fn remove_batch(&self, index_name: &str, ids: Vec<String>) -> Result<BatchResult>;

    fn has(&self, index_name: &str, id: &str) -> Result<bool>;

    fn insert(&self, index_name: &str, document: Map) -> Result<()>;

    fn update(&self, index_name: &str, id: &str, document: Map) -> Result<()>;

    fn change_analysis(&self, index_name: &str, change: &AnalysisChange) -> Result<()>;

    fn drop_index(&self, index_name: &str) -> Result<()>;
}

pub(crate) trait SuggestionsOwner: Send + Sync {
    fn runtime(&self) -> &SuggestionsRuntime;
    fn host(&self) -> &dyn SuggestionsHost;
}

pub(crate) fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

pub(crate) fn wall_ms() -> i64 {
    i64::try_from(now_ms()).unwrap_or(i64::MAX)
}

pub(crate) fn suggestion_state_of(
    engine: &EngineInner,
    name: &str,
) -> Option<Arc<SuggestionState>> {
    engine.held_index(name).map(|held| match held {
        HeldIndex::Open(index) => index.suggestion_state(),
        HeldIndex::Closed(closed) => closed.suggestions,
    })
}

pub(crate) fn suggestion_states(engine: &EngineInner) -> BTreeMap<String, Arc<SuggestionState>> {
    let (open, closed) = engine.held_indexes();
    closed
        .into_iter()
        .map(|listing| (listing.name, listing.closed.suggestions))
        .chain(
            open.iter()
                .map(|index| (index.name.clone(), index.suggestion_state())),
        )
        .collect()
}

pub(crate) fn update_state(
    engine: &EngineInner,
    index_name: &str,
    change: impl FnOnce(&OpenIndexView<'_>, &SuggestionState) -> Result<SuggestionState>,
) -> Result<SuggestionState> {
    let (_name, index) = engine.open_index_in_turn(index_name)?;
    let _writer = index.lock_writes()?;
    let metadata = index.log().map(|log| log.metadata(&index));
    let view = OpenIndexView {
        index: &index,
        has_sync: metadata.as_ref().is_some_and(sync_is_on),
    };
    let next = change(&view, &index.suggestion_state())?;
    if let (Some(log), Some(mut metadata)) = (index.log(), metadata) {
        next.write_metadata(&mut metadata);
        log.write_recorded(metadata)?;
    }
    let _bans = locked(&engine.suggestions.ban_publication);
    index.replace_suggestion_state(next.clone());
    Ok(next)
}

pub(crate) fn warn(
    host: &dyn SuggestionsHost,
    index_name: &str,
    reason: QuerySuggestionsWarningReason,
    file: Option<String>,
    message: Option<String>,
) {
    host.emit(NarsilEvent::QuerySuggestionsWarning {
        index_name: index_name.to_string(),
        reason,
        file,
        message,
    });
}

pub(crate) fn warn_of_failure(
    host: &dyn SuggestionsHost,
    index_name: &str,
    reason: QuerySuggestionsWarningReason,
    error: &NarsilError,
) {
    let message = Some(error.message().to_string());
    warn(host, index_name, reason, None, message);
}
