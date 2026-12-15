use std::collections::BTreeSet;

use crate::error::Result;

use super::checkpoint_files::{manifest_keys, read_current_manifest};
use super::index_state::{FilePins, IndexState, index_poisoned};
use super::store::DurabilityStore;
use super::sync_files::{
    PublishedSnapshot, list_history, read_published, release_published, remove_history,
    remove_only_published, write_published,
};
use super::sync_retention::{HistoryLimits, enforce_history_limits};

pub(crate) struct PinnedPublished {
    pub(crate) published: PublishedSnapshot,
    pub(crate) pins: FilePins,
    pub(crate) replacements_at_pin: u64,
}

impl PinnedPublished {
    pub(crate) fn unreplaced(&self) -> bool {
        self.pins.replacements() == self.replacements_at_pin
    }
}

impl DurabilityStore {
    pub(crate) fn in_publish_turn<T>(
        &self,
        index_name: &str,
        publish: impl FnOnce() -> Result<T>,
    ) -> Result<T> {
        let state = self.inner.index_state(index_name)?;
        let _turn = state.publish_turn.lock().map_err(|_| index_poisoned())?;
        publish()
    }

    pub(crate) fn estimated_archive_bytes(
        &self,
        index_name: &str,
        entry_bytes: u64,
    ) -> Result<u64> {
        Ok(
            read_current_manifest(&self.inner.directory, index_name)?.map_or(0, |manifest| {
                manifest
                    .file_refs()
                    .into_iter()
                    .map(|file| file.bytes.saturating_add(entry_bytes))
                    .fold(0, u64::saturating_add)
            }),
        )
    }

    pub(crate) fn read_file_range(&self, key: &str, offset: u64, length: u64) -> Result<Vec<u8>> {
        self.inner.directory.read_range(key, offset, length)
    }

    fn in_checkpoint_turn<T>(
        &self,
        index_name: &str,
        action: impl FnOnce(&dyn Fn(&str) -> bool, &BTreeSet<String>) -> Result<T>,
    ) -> Result<T> {
        let inner = &self.inner;
        inner.verify()?;
        let state = inner.index_state(index_name)?;
        state.checkpoint_turn.take()?;
        let outcome = (|| {
            let pins = state.pinned()?;
            let keeps = |key: &str| pins.contains_key(key);
            let current = read_current_manifest(&inner.directory, index_name)?
                .map(|manifest| manifest_keys(&manifest))
                .unwrap_or_default();
            action(&keeps, &current)
        })();
        state.checkpoint_turn.give_back();
        inner.guard(outcome)
    }

    pub(crate) fn pin_published(&self, index_name: &str) -> Result<Option<PinnedPublished>> {
        let inner = &self.inner;
        inner.verify()?;
        let state = inner.index_state(index_name)?;
        state.checkpoint_turn.take()?;
        let outcome = (|| {
            let replacements_at_pin = state.replacements();
            let Some(published) = read_published(&inner.directory, index_name)? else {
                return Ok(None);
            };
            let keys: Vec<String> = published.keys.iter().cloned().collect();
            let pins = IndexState::pin(&state, &keys)?;
            Ok(Some(PinnedPublished {
                published,
                pins,
                replacements_at_pin,
            }))
        })();
        state.checkpoint_turn.give_back();
        inner.guard(outcome)
    }

    pub(crate) fn published_snapshot(&self, index_name: &str) -> Option<PublishedSnapshot> {
        read_published(&self.inner.directory, index_name)
            .ok()
            .flatten()
    }

    pub(crate) fn publish_snapshot(
        &self,
        index_name: &str,
        config: &[u8],
        manifest_bytes: &[u8],
    ) -> Result<PublishedSnapshot> {
        let previous = self.published_snapshot(index_name);
        let next = self.inner.guard(write_published(
            &self.inner.directory,
            index_name,
            config,
            manifest_bytes,
        ))?;
        if let Some(previous) = previous {
            self.in_checkpoint_turn(index_name, |keeps, current| {
                remove_only_published(
                    &self.inner.directory,
                    &previous.keys,
                    current,
                    &next.keys,
                    keeps,
                )
            })?;
        }
        Ok(next)
    }

    pub(crate) fn release_sync_files(&self, index_name: &str, with_history: bool) -> Result<()> {
        self.in_checkpoint_turn(index_name, |keeps, current| {
            release_published(
                &self.inner.directory,
                index_name,
                current,
                keeps,
                with_history,
            )
        })
    }

    pub(crate) fn remove_history_files(&self, index_name: &str) -> Result<()> {
        if list_history(&self.inner.directory, index_name, None)?.is_empty() {
            return Ok(());
        }
        self.in_checkpoint_turn(index_name, |_, _| {
            remove_history(&self.inner.directory, index_name, None)
        })
    }

    pub(crate) fn checkpoint_bytes(&self, index_name: &str) -> Result<u64> {
        Ok(
            read_current_manifest(&self.inner.directory, index_name)?.map_or(0, |manifest| {
                manifest
                    .file_refs()
                    .into_iter()
                    .map(|file| file.bytes)
                    .fold(0, u64::saturating_add)
            }),
        )
    }

    pub(crate) fn take_history_moved(&self, index_name: &str) -> bool {
        self.inner
            .index_state(index_name)
            .is_ok_and(|state| state.take_history_moved())
    }

    pub(crate) fn enforce_history(
        &self,
        index_name: &str,
        limits: &HistoryLimits,
        now_ms: u64,
        publish: Option<&mut dyn FnMut() -> Result<PublishedSnapshot>>,
    ) -> Result<usize> {
        self.inner.verify()?;
        let published = self.published_snapshot(index_name);
        enforce_history_limits(
            &self.inner.directory,
            index_name,
            limits,
            now_ms,
            published,
            publish,
        )
    }
}
