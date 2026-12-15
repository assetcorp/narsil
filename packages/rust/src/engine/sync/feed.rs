use std::sync::Arc;

use super::closed::{ClosedSyncState, sync_settings_of};
use super::constants::SYNC_ARCHIVE_ENTRY_ESTIMATE_BYTES;
use super::{log_store_of, sync_epoch_of, sync_is_on};
use crate::durability::change_reader::{LogCursor, LogRead, LogRecord};
use crate::durability::store::DurabilityStore;
use crate::durability::sync_retention::published_archive_bytes;
use crate::engine::change_capture::ChangePosition;
use crate::engine::durable::archive::index_configuration;
use crate::engine::index::IndexState;
use crate::engine::index_lifecycle::{ClosedIndex, HeldIndex};
use crate::engine::{EngineInner, Narsil};
use crate::error::{ErrorCode, NarsilError, Result, index_not_found};
use crate::value::{Map, Value};

#[derive(Debug, Clone, PartialEq)]
pub struct SyncFeedState {
    pub epoch: String,
    pub partition_count: u32,
    pub settings: Map,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SyncBounds {
    pub oldest_seq_no: u64,
    pub head: u64,
    pub highest_seq_no: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SyncEntry {
    pub seq_no: u64,
    pub payload: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SyncRead {
    Entries(Vec<SyncEntry>),
    HistoryGone,
}

pub struct SyncCursor {
    partition_id: u32,
    cursor: LogCursor,
}

impl SyncCursor {
    pub fn after(partition_id: u32, seq_no: u64) -> SyncCursor {
        SyncCursor {
            partition_id,
            cursor: LogCursor::after(seq_no),
        }
    }

    pub fn partition_id(&self) -> u32 {
        self.partition_id
    }

    pub fn position(&self) -> u64 {
        self.cursor.position()
    }
}

fn engine_log_store(engine: &EngineInner, index_name: &str) -> Result<Arc<DurabilityStore>> {
    if !engine.holds_index(index_name) {
        return Err(index_not_found(index_name));
    }
    engine
        .durable
        .as_ref()
        .and_then(|durable| durable.log_store())
        .cloned()
        .ok_or_else(|| {
            NarsilError::new(
                ErrorCode::SYNC_DURABILITY_REQUIRED,
                "Device sync needs write-ahead log durability",
            )
            .with_details([("indexName", Value::from(index_name))])
        })
}

pub(crate) fn open_feed_state(state: &IndexState) -> Result<Option<SyncFeedState>> {
    let Some(log) = state.log().filter(|log| log.log_store().is_some()) else {
        return Ok(None);
    };
    let metadata = log.metadata(state);
    let Some(epoch) = sync_epoch_of(&metadata).filter(|_| sync_is_on(&metadata)) else {
        return Ok(None);
    };
    let configuration = index_configuration(state, &metadata)?;
    Ok(Some(SyncFeedState {
        epoch: epoch.to_string(),
        partition_count: state.partitions().len() as u32,
        settings: sync_settings_of(&configuration),
    }))
}

fn closed_log_head(
    store: &DurabilityStore,
    index: &str,
    closed: &ClosedIndex,
    partition_id: u32,
) -> Result<u64> {
    let heads = match closed.sync.log_heads.get() {
        Some(heads) => heads,
        None => {
            let read = store.stored_log_heads(index, closed.partition_count)?;
            closed.sync.log_heads.get_or_init(|| read)
        }
    };
    Ok(heads.get(partition_id as usize).copied().unwrap_or(0))
}

impl Narsil {
    pub fn sync_feed_state(&self, index: &str) -> Result<Option<SyncFeedState>> {
        self.inner.guard_shutdown()?;
        match self.inner.held_index(index) {
            Some(HeldIndex::Open(state)) => open_feed_state(&state),
            Some(HeldIndex::Closed(closed)) => match closed.sync.state {
                ClosedSyncState::Off => Ok(None),
                ClosedSyncState::On(state) => Ok(Some(state)),
                ClosedSyncState::Unread => open_feed_state(self.inner.open_index(index)?.as_ref()),
            },
            None => Err(index_not_found(index)),
        }
    }

    pub fn sync_bounds(&self, index: &str, partition_id: u32) -> Result<SyncBounds> {
        self.inner.guard_shutdown()?;
        let positions = match self.inner.held_index(index) {
            Some(HeldIndex::Open(state)) => {
                log_store_of(&state)?.log_positions(index, partition_id)?
            }
            Some(HeldIndex::Closed(closed)) => {
                let store = engine_log_store(&self.inner, index)?;
                let head = closed_log_head(&store, index, &closed, partition_id)?;
                store.stored_log_positions(index, partition_id, head)?
            }
            None => return Err(index_not_found(index)),
        };
        Ok(SyncBounds {
            oldest_seq_no: positions.oldest,
            head: positions.head,
            highest_seq_no: positions.highest,
        })
    }

    pub fn read_sync_entries(
        &self,
        index: &str,
        cursor: &mut SyncCursor,
        up_to: u64,
        max_bytes: usize,
    ) -> Result<SyncRead> {
        let store = engine_log_store(&self.inner, index)?;
        let keep = |record: LogRecord| {
            let bytes = record.payload.len();
            (
                SyncEntry {
                    seq_no: record.entry.seq_no as u64,
                    payload: record.payload,
                },
                bytes,
            )
        };
        let read = store.read_log_entries(
            index,
            cursor.partition_id,
            &mut cursor.cursor,
            up_to,
            max_bytes.max(1),
            &keep,
        )?;
        Ok(match read {
            LogRead::Entries(entries) => SyncRead::Entries(entries),
            LogRead::HistoryGone => SyncRead::HistoryGone,
        })
    }

    pub fn sync_bytes_behind(&self, index: &str, positions: &[ChangePosition]) -> Result<u64> {
        let store = engine_log_store(&self.inner, index)?;
        let mut bytes = 0u64;
        for position in positions {
            bytes = bytes.saturating_add(store.log_bytes_after(
                index,
                position.partition_id,
                position.seq_no,
            )?);
        }
        Ok(bytes)
    }

    pub fn sync_snapshot_bytes(&self, index: &str) -> Result<u64> {
        let store = engine_log_store(&self.inner, index)?;
        match store.published_snapshot(index) {
            Some(published) => Ok(published_archive_bytes(&published, index)),
            None => store.estimated_archive_bytes(index, SYNC_ARCHIVE_ENTRY_ESTIMATE_BYTES),
        }
    }

    pub fn vector_fields(&self, index: &str) -> Result<Vec<String>> {
        let state = self.inner.open_index(index)?;
        let mut paths: Vec<String> = state
            .vectors
            .fields()
            .iter()
            .map(|field| field.path.clone())
            .collect();
        paths.sort_by(|left, right| left.chars().cmp(right.chars()));
        Ok(paths)
    }
}
