use std::collections::VecDeque;
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use crate::engine::Narsil;
use crate::engine::sync::source::{ChangeSource, FeedSubscription};
use crate::error::Result;

use super::constants::{CHANGE_FOLLOW_INTERVAL_MS, CHANGE_READ_CHUNK_BYTES};
use super::open::{Opened, open_from_source};
use super::step::{Following, Step, step};
use super::types::{ChangePosition, ChangesEvent, ChangesRequest};

#[derive(Default)]
struct SignalState {
    stopped: bool,
    woken: bool,
}

#[derive(Default)]
struct FeedSignal {
    state: Mutex<SignalState>,
    wake: Condvar,
}

impl FeedSignal {
    fn state(&self) -> MutexGuard<'_, SignalState> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn wake(&self) {
        self.state().woken = true;
        self.wake.notify_all();
    }

    fn stop(&self) {
        self.state().stopped = true;
        self.wake.notify_all();
    }

    fn stopped(&self) -> bool {
        self.state().stopped
    }

    fn take_wake(&self) {
        self.state().woken = false;
    }

    fn wait(&self, timeout: Duration) {
        let state = self.state();
        let _ = self
            .wake
            .wait_timeout_while(state, timeout, |state| !state.woken && !state.stopped);
    }
}

#[derive(Clone)]
pub struct ChangeFeedStop {
    signal: Arc<FeedSignal>,
}

impl ChangeFeedStop {
    pub fn stop(&self) {
        self.signal.stop();
    }
}

pub struct ChangeFeed {
    source: Arc<dyn ChangeSource>,
    index_name: String,
    signal: Arc<FeedSignal>,
    subscriptions: Vec<FeedSubscription>,
    pending: VecDeque<Result<ChangesEvent>>,
    following: Option<Box<Following>>,
}

impl ChangeFeed {
    pub fn follow(
        source: Arc<dyn ChangeSource>,
        index: &str,
        request: &ChangesRequest,
    ) -> Result<ChangeFeed> {
        let opened = open_from_source(source.as_ref(), index, request)?;
        ChangeFeed::start(source, index, opened)
    }

    fn start(source: Arc<dyn ChangeSource>, index: &str, opened: Opened) -> Result<ChangeFeed> {
        let signal = Arc::new(FeedSignal::default());
        let mut feed = ChangeFeed {
            source,
            index_name: index.to_string(),
            signal: Arc::clone(&signal),
            subscriptions: Vec::new(),
            pending: VecDeque::new(),
            following: None,
        };
        match opened {
            Opened::Resync(reason) => feed.pending.push_back(Ok(ChangesEvent::Resync(reason))),
            Opened::Following(following, mut subscribed) => {
                subscribed.bytes_behind = feed.source.bytes_behind(index, &subscribed.positions)?;
                let name = index.to_string();
                let woken = Arc::clone(&signal);
                feed.subscriptions
                    .push(feed.source.listen(Arc::new(move |changed, _| {
                        if changed == name {
                            woken.wake();
                        }
                    })));
                feed.subscriptions.push(feed.source.watch_index(index));
                feed.pending
                    .push_back(Ok(ChangesEvent::Subscribed(subscribed)));
                feed.following = Some(following);
            }
        }
        Ok(feed)
    }

    pub fn stopper(&self) -> ChangeFeedStop {
        ChangeFeedStop {
            signal: Arc::clone(&self.signal),
        }
    }

    pub fn stop(&mut self) {
        self.signal.stop();
        self.finish();
    }

    pub fn is_finished(&self) -> bool {
        self.following.is_none() && self.pending.is_empty()
    }

    pub fn next_within(&mut self, timeout: Duration) -> Option<Result<ChangesEvent>> {
        self.next_event(Some(Instant::now() + timeout), CHANGE_READ_CHUNK_BYTES)
    }

    pub fn next_within_bytes(
        &mut self,
        timeout: Duration,
        max_bytes: usize,
    ) -> Option<Result<ChangesEvent>> {
        let budget = max_bytes.clamp(1, CHANGE_READ_CHUNK_BYTES);
        self.next_event(Some(Instant::now() + timeout), budget)
    }

    pub fn rewind(&mut self, position: ChangePosition) {
        if let Some(following) = self.following.as_mut() {
            following.rewind(position.partition_id as usize, position.seq_no);
        }
    }

    fn finish(&mut self) {
        self.following = None;
        self.subscriptions.clear();
    }

    fn end_with(&mut self, event: Result<ChangesEvent>) -> Option<Result<ChangesEvent>> {
        self.finish();
        Some(event)
    }

    fn next_event(
        &mut self,
        deadline: Option<Instant>,
        budget_bytes: usize,
    ) -> Option<Result<ChangesEvent>> {
        loop {
            if let Some(event) = self.pending.pop_front() {
                return Some(event);
            }
            if self.signal.stopped() {
                self.finish();
                return None;
            }
            let following = self.following.as_mut()?;
            self.signal.take_wake();
            match step(
                self.source.as_ref(),
                &self.index_name,
                following,
                budget_bytes,
            ) {
                Err(error) => return self.end_with(Err(error)),
                Ok(Step::Resync(reason)) => return self.end_with(Ok(ChangesEvent::Resync(reason))),
                Ok(Step::Group(group)) => return Some(Ok(ChangesEvent::Changes(group))),
                Ok(Step::Idle) => {}
            }
            let interval = Duration::from_millis(CHANGE_FOLLOW_INTERVAL_MS);
            let wait = match deadline {
                None => interval,
                Some(deadline) => {
                    let left = deadline.saturating_duration_since(Instant::now());
                    if left.is_zero() {
                        return None;
                    }
                    left.min(interval)
                }
            };
            self.signal.wait(wait);
        }
    }
}

impl Iterator for ChangeFeed {
    type Item = Result<ChangesEvent>;

    fn next(&mut self) -> Option<Result<ChangesEvent>> {
        self.next_event(None, CHANGE_READ_CHUNK_BYTES)
    }
}

impl Drop for ChangeFeed {
    fn drop(&mut self) {
        self.finish();
    }
}

impl Narsil {
    pub fn changes(&self, index: &str, request: &ChangesRequest) -> Result<ChangeFeed> {
        let source: Arc<dyn ChangeSource> = self.feed_source();
        let opened = {
            let (_name, state) = self.inner.open_index_in_turn(index)?;
            let _writer = state.lock_writes()?;
            open_from_source(source.as_ref(), index, request)?
        };
        ChangeFeed::start(source, index, opened)
    }
}
