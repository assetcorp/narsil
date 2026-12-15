use std::sync::atomic::Ordering;

use super::durable::Durable;
use super::{Narsil, callback_scope};
use crate::error::{ErrorCode, NarsilError, Result};

impl Narsil {
    pub fn shutdown(&self) -> Result<()> {
        let inside_adapter_call = self
            .inner
            .durable
            .as_ref()
            .is_some_and(Durable::calling_adapter_on_current_thread);
        if inside_adapter_call
            || self.inner.shutdown_gate.admitted_on_current_thread()
            || callback_scope::dispatching_on_current_thread(&self.inner.lifecycle)
        {
            return Err(NarsilError::new(
                ErrorCode::CONFIG_INVALID,
                "A callback asked the engine to shut down while the engine call that runs it waits to finish, so the engine refuses the call instead of waiting for itself",
            ));
        }
        let inside_callback = callback_scope::dispatching_on_current_thread(&self.inner.events)
            || callback_scope::dispatching_on_current_thread(&self.inner.plugins);
        let turn = self
            .inner
            .shutdown_gate
            .turn(&self.inner.shut_down, inside_callback);
        let Some(_turn) = turn else {
            return Ok(());
        };
        self.inner.search_limits.stop.stop_every_search();
        self.inner.suggestions.stop(&*self.inner);
        self.inner.shut_down.store(true, Ordering::Release);
        for index in self.inner.index_list() {
            index.residency.wake_waiters();
        }
        self.inner.shutdown_gate.await_admitted();
        self.inner.lifecycle.sweeper.stop();
        let indexes = std::mem::take(&mut *self.inner.indexes_mut());
        for index in indexes.values() {
            index.residency.begin_swap();
            let writer = index.write_lock();
            index.retire();
            index.empty_partitions();
            index.vectors.release_files();
            drop(writer);
            index.residency.wake_waiters();
        }
        self.inner.lifecycle.clear();
        let closed = match &self.inner.durable {
            Some(durable) => durable.close(),
            None => Ok(()),
        };
        drop(indexes);
        self.inner.adapters.clear();
        closed
    }
}
