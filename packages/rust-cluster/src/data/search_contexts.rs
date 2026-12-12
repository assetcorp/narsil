use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use narsil::Map;
use tokio::task::JoinHandle;

use super::queries::multi::{Binding, MultiContext, missing};
use crate::constants::{SEARCH_CONTEXT_KEEP_ALIVE_LIMIT_MS, SEARCH_CONTEXT_REAPER_INTERVAL_MS};
use crate::controller::lock;
use crate::coordinator::NodeEvent;
use crate::coordinator::etcd::{EtcdCoordinator, WatchHandle};
use crate::error::ClusterResult;
use crate::node::generate_node_id;

enum Contents {
    Ranked(Arc<RankedDocuments>),
    Multi(Arc<MultiContext>),
}

pub(crate) struct RankedDocuments {
    pub(crate) documents: HashMap<String, Map>,
    pub(crate) vector_paths: Vec<String>,
}

struct SearchContext {
    coordinator_node_id: String,
    keep_alive: Duration,
    expires_at: Instant,
    contents: Contents,
}

#[derive(Default)]
pub(crate) struct SearchContexts {
    pub(super) workers: super::queries::multi::workers::Workers,
    contexts: Mutex<HashMap<String, SearchContext>>,
    reaper: Mutex<Option<JoinHandle<()>>>,
    departures: Mutex<Option<WatchHandle>>,
}

pub(crate) fn keep_alive_of(requested_ms: u64) -> Duration {
    Duration::from_millis(requested_ms.min(SEARCH_CONTEXT_KEEP_ALIVE_LIMIT_MS))
}

impl SearchContexts {
    pub(crate) fn open(
        &self,
        coordinator_node_id: &str,
        keep_alive: Duration,
        ranked: RankedDocuments,
    ) -> ClusterResult<String> {
        self.store(
            coordinator_node_id,
            keep_alive,
            Contents::Ranked(Arc::new(ranked)),
        )
    }

    pub(super) fn open_multi(
        &self,
        owner: &str,
        keep_alive: Duration,
        context: MultiContext,
    ) -> ClusterResult<String> {
        self.store(owner, keep_alive, Contents::Multi(Arc::new(context)))
    }

    fn store(
        &self,
        coordinator_node_id: &str,
        keep_alive: Duration,
        contents: Contents,
    ) -> ClusterResult<String> {
        let context_id = generate_node_id()?;
        let at = Instant::now();
        let mut contexts = lock(&self.contexts);
        contexts.retain(|_, context| context.expires_at > at);
        if matches!(contents, Contents::Multi(_))
            && contexts.len() >= crate::constants::MAX_MULTI_CONTEXTS
        {
            return Err(crate::error::ClusterError::new(
                crate::error::codes::TOO_MANY_REQUESTS,
                "Too many search contexts",
            ));
        }
        contexts.insert(
            context_id.clone(),
            SearchContext {
                coordinator_node_id: coordinator_node_id.to_string(),
                keep_alive,
                expires_at: at + keep_alive,
                contents,
            },
        );
        Ok(context_id)
    }

    pub(crate) fn read(&self, context_id: &str) -> Option<Arc<RankedDocuments>> {
        let mut contexts = lock(&self.contexts);
        let at = Instant::now();
        let context = contexts.get_mut(context_id)?;
        if context.expires_at <= at {
            contexts.remove(context_id);
            return None;
        }
        let Contents::Ranked(ranked) = &context.contents else {
            return None;
        };
        context.expires_at = at + context.keep_alive;
        Some(Arc::clone(ranked))
    }

    pub(crate) fn release(&self, context_id: &str) {
        let mut contexts = lock(&self.contexts);
        if contexts
            .get(context_id)
            .is_some_and(|c| matches!(c.contents, Contents::Ranked(_)))
        {
            contexts.remove(context_id);
        }
    }

    pub(super) fn multi(
        &self,
        id: &str,
        owner: &str,
        binding: &Binding,
        close: bool,
    ) -> ClusterResult<Option<Arc<MultiContext>>> {
        let mut contexts = lock(&self.contexts);
        let at = Instant::now();
        if contexts.get(id).is_some_and(|c| c.expires_at <= at) {
            contexts.remove(id);
        }
        let Some(context) = contexts.get(id) else {
            return if close { Ok(None) } else { Err(missing()) };
        };
        let Contents::Multi(state) = &context.contents else {
            return Err(missing());
        };
        if context.coordinator_node_id != owner || &state.binding != binding {
            return Err(missing());
        }
        if close {
            contexts.remove(id);
            Ok(None)
        } else {
            Ok(Some(state.clone()))
        }
    }

    pub(super) fn refresh(&self, id: &str) -> ClusterResult<()> {
        let mut contexts = lock(&self.contexts);
        let context = contexts.get_mut(id).ok_or_else(missing)?;
        context.expires_at = Instant::now() + context.keep_alive;
        Ok(())
    }

    fn release_coordinator(&self, coordinator_node_id: &str) {
        lock(&self.contexts)
            .retain(|_, context| context.coordinator_node_id != coordinator_node_id);
    }

    fn reap(&self) {
        let at = Instant::now();
        lock(&self.contexts).retain(|_, context| context.expires_at > at);
    }

    pub(crate) async fn start(
        self: &Arc<Self>,
        coordinator: &EtcdCoordinator,
    ) -> ClusterResult<()> {
        let contexts = Arc::downgrade(self);
        let departures = coordinator
            .watch_nodes(move |event| {
                if let (NodeEvent::Left(node_id), Some(contexts)) = (event, contexts.upgrade()) {
                    contexts.release_coordinator(&node_id);
                }
            })
            .await?;
        if let Some(previous) = lock(&self.departures).replace(departures) {
            previous.stop();
        }
        let contexts = Arc::downgrade(self);
        let reaper = tokio::spawn(async move {
            let mut ticks =
                tokio::time::interval(Duration::from_millis(SEARCH_CONTEXT_REAPER_INTERVAL_MS));
            loop {
                ticks.tick().await;
                let Some(contexts) = contexts.upgrade() else {
                    return;
                };
                contexts.reap();
            }
        });
        if let Some(previous) = lock(&self.reaper).replace(reaper) {
            previous.abort();
        }
        Ok(())
    }

    pub(crate) fn stop(&self) {
        if let Some(departures) = lock(&self.departures).take() {
            departures.stop();
        }
        if let Some(reaper) = lock(&self.reaper).take() {
            reaper.abort();
        }
        lock(&self.contexts).clear();
        self.workers.stop();
    }
}
