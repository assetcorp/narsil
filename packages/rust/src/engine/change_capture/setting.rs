use std::sync::Arc;

use crate::durability::store::DurabilityStore;
use crate::engine::Narsil;
use crate::engine::events::FeedChange;
use crate::engine::index::IndexState;
use crate::engine::sync::{new_sync_epoch, require_limit};
use crate::error::{ErrorCode, NarsilError, Result};
use crate::format::metadata::IndexMetadata;
use crate::format::metadata_parts::ChangesSetting as StoredChangesSetting;
use crate::value::Value;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ChangesSetting {
    pub enabled: bool,
    pub previous_document: bool,
    pub history_max_age_ms: Option<u64>,
    pub history_max_bytes: Option<u64>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ChangesStatus {
    pub enabled: bool,
    pub previous_document: bool,
    pub history_max_age_ms: Option<u64>,
    pub history_max_bytes: Option<u64>,
    pub epoch: Option<String>,
}

fn log_store_of(index: &IndexState) -> Result<Arc<DurabilityStore>> {
    index
        .log()
        .and_then(|log| log.log_store())
        .cloned()
        .ok_or_else(|| {
            NarsilError::new(
                ErrorCode::CHANGES_DURABILITY_REQUIRED,
                format!(
                    "Index \"{}\" needs write-ahead log durability for change capture, because the feed reads the log",
                    index.name
                ),
            )
            .with_details([("indexName", Value::from(index.name.as_str()))])
        })
}

fn turn_off(
    index: &IndexState,
    store: &DurabilityStore,
    mut metadata: IndexMetadata,
) -> Result<()> {
    let Some(log) = index.log() else {
        return Ok(());
    };
    metadata.changes = None;
    if !metadata.syncs_devices() {
        metadata.sync_epoch = None;
    }
    log.write_recorded(metadata.clone())?;
    if metadata.keeps_history() {
        return Ok(());
    }
    store.remove_history_files(&index.name)
}

fn apply_setting(
    index: &IndexState,
    store: &DurabilityStore,
    setting: &ChangesSetting,
) -> Result<Option<FeedChange>> {
    let _writer = index.lock_writes()?;
    let Some(log) = index.log() else {
        return Ok(None);
    };
    let mut metadata = log.metadata(index);
    let was_on = metadata.captures_changes();
    if !setting.enabled {
        if !was_on {
            return Ok(None);
        }
        turn_off(index, store, metadata)?;
        return Ok(Some(FeedChange::ChangesOff));
    }
    let stops_previous =
        was_on && metadata.records_previous_documents() && !setting.previous_document;
    metadata.changes = Some(StoredChangesSetting {
        enabled: true,
        previous_document: setting.previous_document.then_some(true),
        history_max_age_ms: setting.history_max_age_ms,
        history_max_bytes: setting.history_max_bytes,
    });
    let keeps_epoch = was_on || metadata.syncs_devices();
    if !keeps_epoch {
        store.release_sync_files(&index.name, true)?;
    }
    if !keeps_epoch || metadata.sync_epoch.is_none() {
        metadata.sync_epoch = Some(new_sync_epoch()?);
    }
    log.write_recorded(metadata)?;
    Ok(stops_previous.then_some(FeedChange::PreviousDocumentOff))
}

fn status_of(metadata: &IndexMetadata) -> ChangesStatus {
    match (&metadata.changes, &metadata.sync_epoch) {
        (Some(changes), Some(epoch)) if changes.enabled => ChangesStatus {
            enabled: true,
            previous_document: changes.records_previous_documents(),
            history_max_age_ms: changes.history_max_age_ms,
            history_max_bytes: changes.history_max_bytes,
            epoch: Some(epoch.clone()),
        },
        _ => ChangesStatus::default(),
    }
}

impl Narsil {
    pub fn update_changes(&self, index: &str, setting: &ChangesSetting) -> Result<()> {
        self.inner.open_index(index)?;
        require_limit("changes", "historyMaxAgeMs", setting.history_max_age_ms)?;
        require_limit("changes", "historyMaxBytes", setting.history_max_bytes)?;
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

    pub fn get_changes_setting(&self, index: &str) -> Result<ChangesStatus> {
        let state = self.inner.open_index(index)?;
        Ok(match state.log() {
            Some(log) => status_of(&log.metadata(&state)),
            None => ChangesStatus::default(),
        })
    }
}
