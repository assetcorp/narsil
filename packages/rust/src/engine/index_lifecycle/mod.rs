mod close;
pub(crate) mod constants;
mod limits;
mod reading;
mod reopen;
pub(crate) mod residency;
mod sweep;

use std::collections::HashMap;
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::Instant;

use super::engine_config::LifecycleLimits;
use super::index::{IndexState, guarded};
use super::name_turns::NameTurn;
use super::query_suggestions::stored_state::SuggestionState;
use super::registration::Registration;
use super::sync::closed::ClosedSync;
use super::{EngineInner, Narsil};
use crate::config::IndexConfig;
pub(crate) use crate::error::index_not_found;
use crate::error::{NarsilError, Result};
pub(crate) use close::{close_index, closed_facts};
pub(crate) use limits::enforce_limits;
pub(crate) use reading::{PreparedRead, ReadingIndex};
pub(crate) use reopen::reopen_index;
use residency::WritableIndex;
pub(crate) use sweep::Sweeper;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IndexResidencyState {
    Open,
    Closed,
    ReopenFailed,
}

#[derive(Clone)]
pub(crate) struct ClosedIndex {
    pub(crate) config: Arc<IndexConfig>,
    pub(crate) document_count: u64,
    pub(crate) saved_bytes: Option<u64>,
    pub(crate) partition_count: usize,
    pub(crate) language: String,
    pub(crate) suggestions: Arc<SuggestionState>,
    pub(crate) sync_on: bool,
    pub(crate) sync: ClosedSync,
}

pub(crate) enum HeldIndex {
    Open(Arc<IndexState>),
    Closed(ClosedIndex),
}

pub(crate) struct ClosedListing {
    pub(crate) name: String,
    pub(crate) closed: ClosedIndex,
    pub(crate) state: IndexResidencyState,
    pub(crate) reopen_count: u64,
}

#[derive(Default)]
pub(crate) struct ClosedRegistry {
    pub(crate) entries: HashMap<String, ClosedEntry>,
    pub(crate) waiters: HashMap<String, usize>,
}

pub(crate) struct ClosedEntry {
    pub(crate) closed: ClosedIndex,
    _registration: Option<Registration>,
    pub(crate) reopening: bool,
    pub(crate) failures: u32,
    pub(crate) retry_at: Option<Instant>,
    pub(crate) last_error: Option<NarsilError>,
    pub(crate) reopen_failed: bool,
    pub(crate) reopen_count: u64,
}

impl ClosedEntry {
    pub(super) fn from_open(closed: ClosedIndex, index: &IndexState) -> ClosedEntry {
        Self::new(
            closed,
            index.residency.reopen_count(),
            guarded(&index.registration).take(),
        )
    }

    pub(super) fn new(
        closed: ClosedIndex,
        reopen_count: u64,
        registration: Option<Registration>,
    ) -> ClosedEntry {
        ClosedEntry {
            closed,
            _registration: registration,
            reopening: false,
            failures: 0,
            retry_at: None,
            last_error: None,
            reopen_failed: false,
            reopen_count,
        }
    }
}

pub(crate) struct IndexLifecycle {
    pub(crate) limits: Option<LifecycleLimits>,
    epoch: Instant,
    closed: Mutex<ClosedRegistry>,
    pub(crate) changed: Condvar,
    pub(crate) sweeper: Sweeper,
}

impl IndexLifecycle {
    pub(crate) fn new(limits: Option<LifecycleLimits>) -> IndexLifecycle {
        IndexLifecycle {
            limits,
            epoch: Instant::now(),
            closed: Mutex::new(ClosedRegistry::default()),
            changed: Condvar::new(),
            sweeper: Sweeper::default(),
        }
    }

    pub(crate) fn now_ms(&self) -> u64 {
        u64::try_from(self.epoch.elapsed().as_millis()).unwrap_or(u64::MAX)
    }

    fn tracks_access(&self) -> bool {
        self.limits.is_some()
    }

    pub(crate) fn touch(&self, index: &IndexState) {
        if self.tracks_access() {
            index.residency.touch(self.now_ms());
        }
    }

    pub(crate) fn waiter_limit(&self) -> usize {
        self.limits
            .map_or(constants::DEFAULT_MAX_REOPEN_WAITERS, |limits| {
                limits.max_reopen_waiters
            })
    }

    pub(crate) fn registry(&self) -> MutexGuard<'_, ClosedRegistry> {
        self.closed
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub(crate) fn holds_closed(&self, name: &str) -> bool {
        self.registry().entries.contains_key(name)
    }

    pub(crate) fn closed_index(&self, name: &str) -> Option<ClosedIndex> {
        self.registry()
            .entries
            .get(name)
            .map(|entry| entry.closed.clone())
    }

    pub(crate) fn record_closed(&self, name: &str, entry: ClosedEntry) {
        self.registry().entries.insert(name.to_string(), entry);
    }

    pub(crate) fn forget(&self, name: &str) -> Option<ClosedEntry> {
        let removed = self.registry().entries.remove(name);
        self.changed.notify_all();
        removed
    }

    pub(crate) fn clear(&self) {
        self.registry().entries.clear();
        self.changed.notify_all();
    }
}

impl EngineInner {
    pub(crate) fn refuse_while_memory_full(&self, name: &str) -> Result<()> {
        let Err(refusal) = self.memory.refuse_while_full(name) else {
            return Ok(());
        };
        self.guard_shutdown()?;
        if !self.holds_index(name) {
            return Err(index_not_found(name));
        }
        Err(refusal)
    }

    pub(crate) fn held_index(&self, name: &str) -> Option<HeldIndex> {
        if let Some(index) = self.open_index_named(name) {
            return Some(HeldIndex::Open(index));
        }
        let registry = self.lifecycle.registry();
        if let Some(entry) = registry.entries.get(name) {
            return Some(HeldIndex::Closed(entry.closed.clone()));
        }
        self.open_index_named(name).map(HeldIndex::Open)
    }

    pub(crate) fn holds_index(&self, name: &str) -> bool {
        self.held_index(name).is_some()
    }

    pub(crate) fn held_indexes(&self) -> (Vec<Arc<IndexState>>, Vec<ClosedListing>) {
        let registry = self.lifecycle.registry();
        let open = self.index_list();
        let closed = registry
            .entries
            .iter()
            .filter(|(name, _)| !open.iter().any(|index| index.name == **name))
            .map(|(name, entry)| ClosedListing {
                name: name.clone(),
                closed: entry.closed.clone(),
                state: match entry.reopen_failed {
                    true => IndexResidencyState::ReopenFailed,
                    false => IndexResidencyState::Closed,
                },
                reopen_count: entry.reopen_count,
            })
            .collect();
        (open, closed)
    }

    pub(crate) fn reach_index(&self, name: &str) -> Result<Arc<IndexState>> {
        if let Some(index) = self.open_index_named(name) {
            self.lifecycle.touch(&index);
            return Ok(index);
        }
        if !self.holds_index(name) {
            return Err(index_not_found(name));
        }
        reopen_index(self, name, false)
    }

    pub(crate) fn writable_index(&self, name: &str) -> Result<WritableIndex> {
        loop {
            let index = self.open_index(name)?;
            match WritableIndex::enter(index) {
                Ok(writable) => return Ok(writable),
                Err(closing) => closing
                    .residency
                    .wait_for_close(&closing, self.lifecycle.waiter_limit())?,
            }
        }
    }

    pub(crate) fn open_index_in_turn(&self, name: &str) -> Result<(NameTurn<'_>, Arc<IndexState>)> {
        loop {
            let index = self.open_index(name)?;
            let turn = self.names.take(name)?;
            if self
                .open_index_named(name)
                .is_some_and(|current| Arc::ptr_eq(&current, &index))
            {
                return Ok((turn, index));
            }
        }
    }

    pub(crate) fn on_current_index<T>(
        &self,
        name: &str,
        mut call: impl FnMut(&Arc<IndexState>) -> Result<T>,
    ) -> Result<T> {
        let mut attempt = 1;
        loop {
            let index = self.open_index(name)?;
            let outcome = call(&index);
            if outcome.is_err()
                && index.is_retired()
                && attempt < super::constants::MAX_REPLACED_WRITE_ATTEMPTS
            {
                attempt += 1;
                continue;
            }
            return outcome;
        }
    }
}

impl Narsil {
    pub fn open_index(&self, name: &str) -> Result<()> {
        let engine = &*self.inner;
        engine.guard_shutdown()?;
        if !engine.holds_index(name) {
            return Err(index_not_found(name));
        }
        let index = reopen_index(engine, name, true)?;
        engine.lifecycle.touch(&index);
        enforce_limits(engine, Some(name));
        Ok(())
    }

    pub fn close_index(&self, name: &str) -> Result<()> {
        close_index(&self.inner, name, false).map(|_| ())
    }
}
