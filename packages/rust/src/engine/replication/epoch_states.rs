use super::PartitionCopies;
use crate::engine::index::IndexState;
use crate::error::{ErrorCode, NarsilError, Result};
use crate::format::metadata::IndexMetadata;
use crate::format::metadata_parts::{
    ChangesSetting as StoredChangesSetting, SyncSetting as StoredSyncSetting,
};
use crate::value::Value;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CopySyncState {
    pub history_max_age_ms: Option<u64>,
    pub history_max_bytes: Option<u64>,
    pub active: bool,
    pub epoch: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CopyChangesState {
    pub previous_document: bool,
    pub history_max_age_ms: Option<u64>,
    pub history_max_bytes: Option<u64>,
    pub epoch: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CopyEpochStates {
    pub sync: Option<CopySyncState>,
    pub changes: Option<CopyChangesState>,
}

fn held_states(metadata: &IndexMetadata) -> CopyEpochStates {
    let epoch = metadata.sync_epoch.clone();
    let sync = match (&metadata.sync, &epoch) {
        (Some(sync), Some(epoch)) if sync.enabled => Some(CopySyncState {
            history_max_age_ms: sync.history_max_age_ms,
            history_max_bytes: sync.history_max_bytes,
            active: metadata.sync_active == Some(true),
            epoch: epoch.clone(),
        }),
        _ => None,
    };
    let changes = match (&metadata.changes, &epoch) {
        (Some(changes), Some(epoch)) if changes.enabled => Some(CopyChangesState {
            previous_document: changes.records_previous_documents(),
            history_max_age_ms: changes.history_max_age_ms,
            history_max_bytes: changes.history_max_bytes,
            epoch: epoch.clone(),
        }),
        _ => None,
    };
    CopyEpochStates { sync, changes }
}

fn epoch_of(states: &CopyEpochStates) -> Option<&str> {
    states
        .sync
        .as_ref()
        .map(|sync| sync.epoch.as_str())
        .or_else(|| {
            states
                .changes
                .as_ref()
                .map(|changes| changes.epoch.as_str())
        })
}

fn require_epoch(epoch: Option<&str>) -> Result<()> {
    match epoch {
        Some(epoch) if !crate::format::metadata_parts::is_sync_epoch(epoch) => {
            Err(NarsilError::new(
                ErrorCode::CONFIG_INVALID,
                "A copy's epoch must be 32 lowercase hexadecimal digits",
            )
            .with_details([("epoch", Value::from(epoch))]))
        }
        _ => Ok(()),
    }
}

fn adopt(metadata: &mut IndexMetadata, next: &CopyEpochStates) {
    metadata.sync = next.sync.as_ref().map(|sync| StoredSyncSetting {
        enabled: true,
        history_max_age_ms: sync.history_max_age_ms,
        history_max_bytes: sync.history_max_bytes,
    });
    metadata.sync_active = next.sync.as_ref().map(|sync| sync.active);
    metadata.changes = next.changes.as_ref().map(|changes| StoredChangesSetting {
        enabled: true,
        previous_document: changes.previous_document.then_some(true),
        history_max_age_ms: changes.history_max_age_ms,
        history_max_bytes: changes.history_max_bytes,
    });
    metadata.sync_epoch = epoch_of(next).map(str::to_string);
}

fn release(index: &IndexState, with_history: bool) -> Result<()> {
    match index.log().and_then(|log| log.log_store()) {
        Some(store) => store.release_sync_files(&index.name, with_history),
        None => Ok(()),
    }
}

impl PartitionCopies<'_> {
    pub fn adopt_epoch_states(&self, index: &str, next: &CopyEpochStates) -> Result<bool> {
        require_epoch(next.sync.as_ref().map(|sync| sync.epoch.as_str()))?;
        require_epoch(next.changes.as_ref().map(|changes| changes.epoch.as_str()))?;
        let state = match self.engine.open_index(index) {
            Ok(state) => state,
            Err(error) if error.code() == ErrorCode::INDEX_NOT_FOUND => return Ok(false),
            Err(error) => return Err(error),
        };
        let _writer = state.lock_writes()?;
        let Some(log) = state.log() else {
            return Ok(false);
        };
        let mut metadata = log.metadata(&state);
        let held = held_states(&metadata);
        if held == *next {
            return Ok(false);
        }
        let (held_epoch, next_epoch) = (epoch_of(&held), epoch_of(next));
        if held_epoch.is_some() && next_epoch.is_some() && held_epoch != next_epoch {
            release(&state, true)?;
        }
        adopt(&mut metadata, next);
        log.write_recorded(metadata)?;
        if next.sync.is_none() && held.sync.is_some() {
            release(&state, next.changes.is_none())?;
        } else if next_epoch.is_none() && held_epoch.is_some() {
            release(&state, true)?;
        }
        Ok(true)
    }
}
