use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};

use super::Narsil;
use super::callback_scope::address_of;
use super::event_hold::{deliver, queue_while_held};
use super::index::IndexState;
use super::query_suggestions::types::{
    QuerySuggestionsBuildPhase, QuerySuggestionsBuildTrigger, QuerySuggestionsWarningReason,
};
use crate::error::NarsilError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum NarsilEventKind {
    Write,
    PartitionRebalance,
    PartitionWatermark,
    AnalysisRebuild,
    LayoutUpgrade,
    DurabilityError,
    QuerySuggestionsBuild,
    QuerySuggestionsWarning,
    FeedChange,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum FeedChange {
    SyncOff,
    Epoch,
    Settings,
    ChangesOff,
    PreviousDocumentOff,
    Dropped,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum WorkStatus {
    Started,
    Completed,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum EarlierLayout {
    Manifest,
    Bundle,
}

#[derive(Debug, Clone, PartialEq)]
#[non_exhaustive]
pub enum NarsilEvent {
    Write {
        index_name: String,
    },
    PartitionRebalance {
        index_name: String,
        old_count: usize,
        new_count: usize,
    },
    PartitionWatermark {
        index_name: String,
        document_count: u64,
        capacity: u64,
        partition_count: usize,
    },
    AnalysisRebuild {
        index_name: String,
        status: WorkStatus,
        partitions_rebuilt: usize,
        partition_count: usize,
        error: Option<NarsilError>,
    },
    LayoutUpgrade {
        index_name: String,
        status: WorkStatus,
        layout: EarlierLayout,
        error: Option<NarsilError>,
    },
    DurabilityError {
        index_name: String,
        error: NarsilError,
    },
    QuerySuggestionsBuild {
        index_name: String,
        build_id: String,
        phase: QuerySuggestionsBuildPhase,
        trigger: QuerySuggestionsBuildTrigger,
        published: u64,
        removed: u64,
        discarded: u64,
        error_code: Option<String>,
    },
    QuerySuggestionsWarning {
        index_name: String,
        reason: QuerySuggestionsWarningReason,
        file: Option<String>,
        message: Option<String>,
    },
    FeedChange {
        index_name: String,
        change: FeedChange,
    },
}

impl NarsilEvent {
    pub fn kind(&self) -> NarsilEventKind {
        match self {
            NarsilEvent::Write { .. } => NarsilEventKind::Write,
            NarsilEvent::PartitionRebalance { .. } => NarsilEventKind::PartitionRebalance,
            NarsilEvent::PartitionWatermark { .. } => NarsilEventKind::PartitionWatermark,
            NarsilEvent::AnalysisRebuild { .. } => NarsilEventKind::AnalysisRebuild,
            NarsilEvent::LayoutUpgrade { .. } => NarsilEventKind::LayoutUpgrade,
            NarsilEvent::DurabilityError { .. } => NarsilEventKind::DurabilityError,
            NarsilEvent::QuerySuggestionsBuild { .. } => NarsilEventKind::QuerySuggestionsBuild,
            NarsilEvent::QuerySuggestionsWarning { .. } => NarsilEventKind::QuerySuggestionsWarning,
            NarsilEvent::FeedChange { .. } => NarsilEventKind::FeedChange,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct ListenerId(u64);

pub(crate) type Listener = Arc<dyn Fn(&NarsilEvent) + Send + Sync>;

#[derive(Default)]
pub(crate) struct EventBus {
    listeners: RwLock<Vec<(ListenerId, NarsilEventKind, Listener)>>,
    next_id: AtomicU64,
    watermarks: Mutex<HashMap<String, u64>>,
}

impl EventBus {
    fn listens(&self, kind: NarsilEventKind) -> bool {
        self.listeners
            .read()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .iter()
            .any(|(_, listened, _)| *listened == kind)
    }

    pub(crate) fn emit(&self, event: NarsilEvent) {
        let kind = event.kind();
        let listeners: Vec<Listener> = self
            .listeners
            .read()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .iter()
            .filter(|(_, listened, _)| *listened == kind)
            .map(|(_, _, listener)| Arc::clone(listener))
            .collect();
        if listeners.is_empty() {
            return;
        }
        let dispatcher = address_of(self);
        if let Some((listeners, event)) = queue_while_held(dispatcher, listeners, event) {
            deliver(dispatcher, &listeners, &event);
        }
    }

    pub(crate) fn add_listener(&self, kind: NarsilEventKind, listener: Listener) -> ListenerId {
        let id = ListenerId(self.next_id.fetch_add(1, Ordering::Relaxed));
        self.listeners
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .push((id, kind, listener));
        id
    }

    pub(crate) fn remove_listener(&self, id: ListenerId) -> bool {
        let mut listeners = self
            .listeners
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let before = listeners.len();
        listeners.retain(|(registered, _, _)| *registered != id);
        listeners.len() != before
    }

    pub(crate) fn wrote(&self, index_name: &str) {
        if self.listens(NarsilEventKind::Write) {
            self.emit(NarsilEvent::Write {
                index_name: index_name.to_string(),
            });
        }
    }

    pub(crate) fn feed_changed(&self, index_name: &str, change: FeedChange) {
        if self.listens(NarsilEventKind::FeedChange) {
            self.emit(NarsilEvent::FeedChange {
                index_name: index_name.to_string(),
                change,
            });
        }
    }

    pub(crate) fn epoch_moved(
        &self,
        index_name: &str,
        before: Option<String>,
        after: Option<String>,
    ) {
        if before.is_some() && after.is_some() && before != after {
            self.feed_changed(index_name, FeedChange::Epoch);
        }
    }

    pub(crate) fn check_watermark(&self, index: &IndexState) {
        let config = index.config();
        let Some((per_partition, watermark)) = config
            .partitions
            .and_then(|limits| Some((limits.max_docs_per_partition?, limits.watermark?)))
        else {
            return;
        };
        let partition_count = index.partitions().len();
        let capacity = per_partition.saturating_mul(partition_count as u64);
        let document_count = index.document_count();
        let reached = document_count as f64 >= watermark * capacity as f64;
        {
            let mut watermarks = self
                .watermarks
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if !reached {
                watermarks.remove(&index.name);
                return;
            }
            if watermarks.insert(index.name.clone(), capacity) == Some(capacity) {
                return;
            }
        }
        self.emit(NarsilEvent::PartitionWatermark {
            index_name: index.name.clone(),
            document_count,
            capacity,
            partition_count,
        });
    }

    pub(crate) fn forget(&self, index_name: &str) {
        self.watermarks
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .remove(index_name);
    }
}

impl Narsil {
    pub fn on(
        &self,
        kind: NarsilEventKind,
        listener: impl Fn(&NarsilEvent) + Send + Sync + 'static,
    ) -> ListenerId {
        self.inner.events.add_listener(kind, Arc::new(listener))
    }

    pub fn off(&self, id: ListenerId) -> bool {
        self.inner.events.remove_listener(id)
    }
}
