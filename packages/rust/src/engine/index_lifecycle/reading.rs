use std::ops::Deref;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use super::ClosedListing;
use super::residency::{IndexResidency, held};
use crate::engine::EngineInner;
use crate::engine::callback_scope::{self, CallbackScope};
use crate::engine::index::IndexState;
use crate::error::Result;

pub(crate) trait PreparedRead {
    fn holds_for(&self, index: &IndexState) -> bool;

    fn supersede(&mut self);
}

pub(crate) struct ReadingIndex {
    index: Arc<IndexState>,
    _scope: CallbackScope,
    _held_on_thread: CallbackScope,
}

impl ReadingIndex {
    pub(crate) fn enter(
        engine: &EngineInner,
        index: Arc<IndexState>,
    ) -> std::result::Result<ReadingIndex, Arc<IndexState>> {
        let residency = &index.residency;
        residency.active_reads.fetch_add(1, Ordering::SeqCst);
        let held_on_thread = callback_scope::dispatching_on_current_thread(&*index);
        if (residency.swapping.load(Ordering::SeqCst) && !held_on_thread) || index.is_retired() {
            residency.leave_read();
            return Err(index);
        }
        let held_on_thread = CallbackScope::enter(&*index);
        Ok(ReadingIndex {
            index,
            _scope: CallbackScope::enter(&engine.lifecycle),
            _held_on_thread: held_on_thread,
        })
    }
}

impl Deref for ReadingIndex {
    type Target = IndexState;

    fn deref(&self) -> &IndexState {
        &self.index
    }
}

impl Drop for ReadingIndex {
    fn drop(&mut self) {
        self.index.residency.leave_read();
    }
}

impl IndexResidency {
    fn leave_read(&self) {
        self.active_reads.fetch_sub(1, Ordering::SeqCst);
        if self.swapping.load(Ordering::SeqCst) {
            let _turn = held(&self.turn);
            self.changed.notify_all();
        }
    }

    pub(crate) fn begin_swap(&self) {
        self.swapping.store(true, Ordering::SeqCst);
        let mut turn = held(&self.turn);
        while self.active_reads.load(Ordering::SeqCst) > 0 {
            turn = self
                .changed
                .wait(turn)
                .unwrap_or_else(|poisoned| poisoned.into_inner());
        }
    }

    pub(crate) fn end_swap(&self) {
        let _turn = held(&self.turn);
        self.swapping.store(false, Ordering::SeqCst);
        self.changed.notify_all();
    }

    fn wait_for_swap(&self, index: &IndexState, shut_down: &AtomicBool) {
        let mut turn = held(&self.turn);
        while self.swapping.load(Ordering::SeqCst)
            && !index.is_retired()
            && !shut_down.load(Ordering::Acquire)
        {
            turn = self
                .changed
                .wait(turn)
                .unwrap_or_else(|poisoned| poisoned.into_inner());
        }
    }
}

impl EngineInner {
    pub(crate) fn read_index<T>(
        &self,
        name: &str,
        read: impl FnOnce(&IndexState) -> Result<T>,
    ) -> Result<T> {
        loop {
            let index = self.open_index(name)?;
            match ReadingIndex::enter(self, index) {
                Ok(reading) => return read(&reading),
                Err(swapped) => swapped.residency.wait_for_swap(&swapped, &self.shut_down),
            }
        }
    }

    pub(crate) fn read_held_indexes<T>(
        &self,
        list: impl FnOnce(&[&IndexState], Vec<ClosedListing>) -> T,
    ) -> T {
        loop {
            if self.shut_down.load(Ordering::Acquire) {
                return list(&[], Vec::new());
            }
            let (open, closed) = self.held_indexes();
            let mut reading = Vec::with_capacity(open.len());
            let mut swapped = None;
            for index in open {
                match ReadingIndex::enter(self, index) {
                    Ok(held) => reading.push(held),
                    Err(index) => {
                        swapped = Some(index);
                        break;
                    }
                }
            }
            let Some(index) = swapped else {
                let held: Vec<&IndexState> = reading.iter().map(|held| &**held).collect();
                return list(&held, closed);
            };
            drop(reading);
            index.residency.wait_for_swap(&index, &self.shut_down);
        }
    }

    pub(crate) fn read_index_prepared<P: PreparedRead, T>(
        &self,
        name: &str,
        mut earlier: Option<P>,
        mut prepare: impl FnMut(&IndexState, Option<P>) -> Result<P>,
        read: impl FnOnce(&Arc<IndexState>, P) -> Result<T>,
    ) -> Result<T> {
        loop {
            let index = self.open_index(name)?;
            let mut prepared = prepare(&index, earlier.take())?;
            match ReadingIndex::enter(self, index) {
                Ok(reading) if prepared.holds_for(&reading) => {
                    return read(&reading.index, prepared);
                }
                Ok(reading) => {
                    drop(reading);
                    prepared.supersede();
                }
                Err(swapped) => swapped.residency.wait_for_swap(&swapped, &self.shut_down),
            }
            earlier = Some(prepared);
        }
    }
}
