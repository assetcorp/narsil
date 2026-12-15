use std::sync::Arc;

use super::feed::{SyncBounds, SyncCursor, SyncFeedState, SyncRead};
use crate::engine::change_capture::ChangePosition;
use crate::engine::events::FeedChange;
use crate::error::Result;
use crate::filters::Filter;
use crate::value::Map;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default)]
pub enum BoundsFreshness {
    #[default]
    Recent,
    Current,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum FeedSourceChange {
    Advanced,
    Changed(FeedChange),
}

pub type FeedSourceListener = Arc<dyn Fn(&str, FeedSourceChange) + Send + Sync>;

pub type DocumentTest = Box<dyn Fn(&Map) -> Result<bool> + Send + Sync>;

#[derive(Default)]
pub struct FeedSubscription {
    stop: Option<Box<dyn FnOnce() + Send + Sync>>,
}

impl FeedSubscription {
    pub fn new(stop: impl FnOnce() + Send + Sync + 'static) -> FeedSubscription {
        FeedSubscription {
            stop: Some(Box::new(stop)),
        }
    }
}

impl Drop for FeedSubscription {
    fn drop(&mut self) {
        if let Some(stop) = self.stop.take() {
            stop();
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChangesIndexState {
    pub epoch: String,
    pub partition_count: u32,
    pub previous_document: bool,
}

pub trait FeedSource: Send + Sync {
    fn index_state(&self, index: &str) -> Result<Option<SyncFeedState>>;

    fn bounds(
        &self,
        index: &str,
        partition_id: u32,
        freshness: BoundsFreshness,
    ) -> Result<SyncBounds>;

    fn read(
        &self,
        index: &str,
        cursor: &mut SyncCursor,
        up_to: u64,
        max_bytes: usize,
    ) -> Result<SyncRead>;

    fn bytes_behind(&self, index: &str, positions: &[ChangePosition]) -> Result<u64>;

    fn snapshot_bytes(&self, index: &str) -> Result<u64>;

    fn listen(&self, listener: FeedSourceListener) -> FeedSubscription;

    fn watch_index(&self, _index: &str) -> FeedSubscription {
        FeedSubscription::default()
    }

    fn admit_feed(&self, _index: &str) -> Result<()> {
        Ok(())
    }
}

pub trait ChangeSource: FeedSource {
    fn changes_state(&self, index: &str) -> Result<Option<ChangesIndexState>>;

    fn document_test(&self, index: &str, filter: &Filter) -> Result<DocumentTest>;

    fn vector_fields(&self, index: &str) -> Result<Vec<String>>;

    fn index_resting(&self, _index: &str) -> Result<bool> {
        Ok(false)
    }

    fn admit_changes(&self, _index: &str) -> Result<()> {
        Ok(())
    }
}
