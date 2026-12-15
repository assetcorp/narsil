pub(crate) mod closed;
pub(crate) mod constants;
pub(crate) mod engine_source;
pub(crate) mod feed;
pub(crate) mod notify;
pub(crate) mod retention;
pub(crate) mod snapshot;
pub(crate) mod source;

use std::sync::Arc;

use super::Narsil;
use super::index::IndexState;
use crate::durability::store::DurabilityStore;
use crate::engine::events::FeedChange;
use crate::error::{ErrorCode, NarsilError, Result};
use crate::format::metadata::IndexMetadata;
use crate::format::metadata_parts::SyncSetting as StoredSyncSetting;
use crate::value::{Value, number_to_text};
use constants::{MAX_SYNC_LIMIT, SYNC_EPOCH_BYTES};

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SyncSetting {
    pub enabled: bool,
    pub history_max_age_ms: Option<u64>,
    pub history_max_bytes: Option<u64>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SyncStatus {
    pub enabled: bool,
    pub history_max_age_ms: Option<u64>,
    pub history_max_bytes: Option<u64>,
    pub active: bool,
    pub epoch: Option<String>,
}

pub(crate) fn sync_is_on(metadata: &IndexMetadata) -> bool {
    metadata.syncs_devices()
}

pub(crate) fn sync_epoch_of(metadata: &IndexMetadata) -> Option<&str> {
    metadata
        .keeps_epoch()
        .then_some(metadata.sync_epoch.as_deref())
        .flatten()
}

pub(crate) fn new_sync_epoch() -> Result<String> {
    let mut bytes = [0u8; SYNC_EPOCH_BYTES];
    getrandom::fill(&mut bytes).map_err(|error| {
        NarsilError::new(
            ErrorCode::PERSISTENCE_SAVE_FAILED,
            format!("The engine could not read random bytes for an index epoch: {error}"),
        )
    })?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

pub(crate) fn clear_sync(metadata: &mut IndexMetadata) {
    metadata.sync = None;
    metadata.sync_active = None;
    if !metadata.captures_changes() {
        metadata.sync_epoch = None;
    }
}

pub(crate) fn settle_recovered_sync(metadata: &mut IndexMetadata) -> Result<bool> {
    let mut changed = false;
    if metadata.changes.is_some() && !metadata.captures_changes() {
        metadata.changes = None;
        changed = true;
    }
    if !sync_is_on(metadata) {
        changed |= metadata.sync.is_some() || metadata.sync_active.is_some();
        metadata.sync = None;
        metadata.sync_active = None;
    }
    if !metadata.keeps_epoch() {
        changed |= metadata.sync_epoch.is_some();
        metadata.sync_epoch = None;
        return Ok(changed);
    }
    if metadata.sync_epoch.is_some() {
        return Ok(changed);
    }
    if sync_is_on(metadata) {
        metadata.sync_active = Some(false);
    }
    metadata.sync_epoch = Some(new_sync_epoch()?);
    Ok(true)
}

pub(crate) fn renew_sync_epoch(metadata: &mut IndexMetadata) -> Result<bool> {
    if !metadata.keeps_epoch() {
        return Ok(false);
    }
    if sync_is_on(metadata) {
        metadata.sync_active = Some(false);
    }
    metadata.sync_epoch = Some(new_sync_epoch()?);
    Ok(true)
}

pub(crate) fn carry_sync_onto(
    restored: &mut IndexMetadata,
    previous: &IndexMetadata,
) -> Result<bool> {
    restored.changes = None;
    clear_sync(restored);
    if sync_is_on(previous) {
        restored.sync = previous.sync;
    }
    if previous.captures_changes() {
        restored.changes = previous.changes;
    }
    renew_sync_epoch(restored)
}

pub(crate) fn release_sync(index: &IndexState) -> Result<()> {
    match index.log().and_then(|log| log.log_store()) {
        Some(store) => store.release_sync_files(&index.name, true),
        None => Ok(()),
    }
}

pub(crate) fn release_unneeded(
    store: &DurabilityStore,
    index_name: &str,
    metadata: &IndexMetadata,
) -> Result<()> {
    if sync_is_on(metadata) && metadata.keeps_history() {
        return Ok(());
    }
    if !sync_is_on(metadata) {
        return store.release_sync_files(index_name, !metadata.keeps_history());
    }
    store.remove_history_files(index_name)
}

pub(crate) fn renew_epoch_locked(index: &IndexState) -> Result<()> {
    let Some(log) = index.log() else {
        return Ok(());
    };
    let mut metadata = log.metadata(index);
    if !renew_sync_epoch(&mut metadata)? {
        return Ok(());
    }
    log.write_recorded(metadata)?;
    release_sync(index)
}

pub(crate) fn require_limit(feature: &str, name: &str, value: Option<u64>) -> Result<()> {
    match value {
        Some(limit) if limit == 0 || limit > MAX_SYNC_LIMIT => Err(NarsilError::new(
            ErrorCode::CONFIG_INVALID,
            format!("The {feature} setting {name} must be a positive whole number"),
        )
        .with_details([(name, Value::from(number_to_text(limit as f64)))])),
        _ => Ok(()),
    }
}

pub(super) fn log_store_of(index: &IndexState) -> Result<Arc<DurabilityStore>> {
    index
        .log()
        .and_then(|log| log.log_store())
        .cloned()
        .ok_or_else(|| {
            NarsilError::new(
                ErrorCode::SYNC_DURABILITY_REQUIRED,
                format!(
                    "Index \"{}\" needs write-ahead log durability for device sync, because the feed reads the log",
                    index.name
                ),
            )
            .with_details([("indexName", Value::from(index.name.as_str()))])
        })
}

fn require_no_query_suggestions(metadata: &IndexMetadata, index_name: &str) -> Result<()> {
    let enabled = matches!(
        &metadata.query_suggestions,
        Some(Value::Object(setting)) if matches!(setting.get("enabled"), Some(Value::Bool(true)))
    );
    if !enabled {
        return Ok(());
    }
    Err(NarsilError::new(
        ErrorCode::CONFIG_INVALID,
        format!(
            "Index \"{index_name}\" has popular query suggestions on, so it cannot sync to devices: a device receives the whole index of one user, while a suggestion comes from the searches of several people"
        ),
    )
    .with_details([("indexName", Value::from(index_name))]))
}

fn apply_setting(
    index: &IndexState,
    store: &DurabilityStore,
    setting: &SyncSetting,
) -> Result<Option<FeedChange>> {
    let _writer = index.lock_writes()?;
    let Some(log) = index.log() else {
        return Ok(None);
    };
    let mut metadata = log.metadata(index);
    if setting.enabled {
        require_no_query_suggestions(&metadata, &index.name)?;
    }
    let was_on = sync_is_on(&metadata);
    if !setting.enabled {
        if !was_on {
            return Ok(None);
        }
        clear_sync(&mut metadata);
        log.write_recorded(metadata.clone())?;
        release_unneeded(store, &index.name, &metadata)?;
        return Ok(Some(FeedChange::SyncOff));
    }
    let kept_epoch = metadata.captures_changes();
    metadata.sync = Some(StoredSyncSetting {
        enabled: true,
        history_max_age_ms: setting.history_max_age_ms,
        history_max_bytes: setting.history_max_bytes,
    });
    if !was_on {
        store.release_sync_files(&index.name, !kept_epoch)?;
        metadata.sync_active = Some(false);
        if !kept_epoch || metadata.sync_epoch.is_none() {
            metadata.sync_epoch = Some(new_sync_epoch()?);
        }
    }
    log.write_recorded(metadata)?;
    Ok(None)
}

fn status_of(metadata: &IndexMetadata) -> SyncStatus {
    match (&metadata.sync, sync_epoch_of(metadata)) {
        (Some(sync), Some(epoch)) if sync.enabled => SyncStatus {
            enabled: true,
            history_max_age_ms: sync.history_max_age_ms,
            history_max_bytes: sync.history_max_bytes,
            active: metadata.sync_active == Some(true),
            epoch: Some(epoch.to_string()),
        },
        _ => SyncStatus::default(),
    }
}

impl Narsil {
    pub fn update_sync(&self, index: &str, setting: &SyncSetting) -> Result<()> {
        self.inner.open_index(index)?;
        require_limit("sync", "historyMaxAgeMs", setting.history_max_age_ms)?;
        require_limit("sync", "historyMaxBytes", setting.history_max_bytes)?;
        let change = {
            let (_name, state) = self.inner.open_index_in_turn(index)?;
            let store = log_store_of(&state)?;
            apply_setting(&state, &store, setting)?
        };
        if let Some(change) = change {
            self.inner.events.feed_changed(index, change);
        }
        Ok(())
    }

    pub fn get_sync(&self, index: &str) -> Result<SyncStatus> {
        let state = self.inner.open_index(index)?;
        Ok(match state.log() {
            Some(log) => status_of(&log.metadata(&state)),
            None => SyncStatus::default(),
        })
    }
}
