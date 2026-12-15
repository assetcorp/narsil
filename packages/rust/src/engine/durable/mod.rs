pub(crate) mod archive;
mod backing;
mod build;
mod bundle;
mod checkpoint;
mod checkpoint_listing;
mod checkpoint_positions;
mod checkpoint_segments;
mod checkpoint_vectors;
mod compaction;
pub(crate) mod config;
pub(crate) mod constants;
mod earlier;
pub(crate) mod load;
mod load_from_files;
pub(crate) mod load_source;
pub(crate) mod log;
pub(crate) mod metadata;
pub(crate) mod partition_archive;
pub(crate) mod partition_receive;
mod recover;
pub(crate) mod reload;
mod removed_documents;
mod residency;
mod restored;
pub(crate) mod saved_size;
mod schedule;
pub(crate) mod switch;

use std::sync::Arc;

use crate::durability::constants::{
    DEFAULT_CHECKPOINT_INTERVAL_MS, DEFAULT_CHECKPOINT_MUTATION_THRESHOLD,
};
use crate::durability::snapshot_only::SnapshotStore;
use crate::durability::store::DurabilityStore;
use crate::engine::EngineInner;
use crate::engine::index::IndexState;
use crate::error::Result;
use backing::Backing;
use config::{CheckpointLimits, LogTier, SnapshotTier};
use log::IndexLog;
use metadata::created_metadata;
use schedule::CheckpointSchedule;

pub(crate) struct Durable {
    backing: Backing,
    limits: CheckpointLimits,
    schedule: CheckpointSchedule,
}

impl Durable {
    pub(crate) fn open_log(tier: LogTier) -> Result<Durable> {
        let schedule = CheckpointSchedule::new(
            tier.store.checkpoint_interval_ms,
            tier.store.checkpoint_mutation_threshold,
        );
        Ok(Durable {
            backing: Backing::Log(Arc::new(DurabilityStore::open(tier.store)?)),
            limits: tier.limits,
            schedule,
        })
    }

    pub(crate) fn open_snapshot(tier: SnapshotTier) -> Result<Durable> {
        let schedule = CheckpointSchedule::new(
            tier.checkpoint_interval_ms
                .unwrap_or(DEFAULT_CHECKPOINT_INTERVAL_MS),
            tier.checkpoint_mutation_threshold
                .unwrap_or(DEFAULT_CHECKPOINT_MUTATION_THRESHOLD),
        );
        Ok(Durable {
            backing: Backing::Snapshot(Arc::new(SnapshotStore::open(tier.adapter)?)),
            limits: tier.limits,
            schedule,
        })
    }

    pub(crate) fn files(&self) -> &dyn crate::durability::checkpoint_store::CheckpointStore {
        self.backing.files()
    }

    pub(crate) fn log_store(&self) -> Option<&Arc<crate::durability::store::DurabilityStore>> {
        match &self.backing {
            Backing::Log(store) => Some(store),
            Backing::Snapshot(_) => None,
        }
    }

    pub(crate) fn holds_directory(&self) -> bool {
        matches!(self.backing, Backing::Log(_))
    }

    pub(crate) fn calling_adapter_on_current_thread(&self) -> bool {
        match &self.backing {
            Backing::Log(_) => false,
            Backing::Snapshot(store) => store.store().calling_adapter_on_current_thread(),
        }
    }

    pub(crate) fn recover(&self, engine: &Arc<EngineInner>) -> Result<()> {
        recover::recover_indexes(engine, &self.backing, self.limits)?;
        self.schedule.start(engine);
        Ok(())
    }

    pub(crate) fn attach_created(&self, index: &IndexState) -> Result<()> {
        let recorded = created_metadata(&index.name, index.analyser().language());
        let log = IndexLog::new(self.backing.clone(), recorded, self.limits);
        log.write_metadata(index)?;
        index.attach_log(log);
        Ok(())
    }

    pub(crate) fn remove_index(&self, name: &str) -> Result<()> {
        self.backing.remove_index(name)
    }

    pub(crate) fn after_write(&self, index: &IndexState) {
        self.schedule.after_write(index);
    }

    pub(crate) fn request_pass(&self) {
        self.schedule.request_pass();
    }

    pub(crate) fn close(&self) -> Result<()> {
        self.schedule.stop();
        match &self.backing {
            Backing::Log(store) => store.close(),
            Backing::Snapshot(_) => Ok(()),
        }
    }
}

impl Drop for Durable {
    fn drop(&mut self) {
        self.schedule.stop();
    }
}

pub(crate) fn checkpoint_locked(index: &IndexState) -> Result<()> {
    match index.log() {
        Some(log) => checkpoint::write_checkpoint_locked(index, log, None),
        None => Ok(()),
    }
}

pub(crate) fn checkpoint_now(index: &IndexState) -> Result<()> {
    match index.log() {
        Some(log) => checkpoint::write_checkpoint(index, log, None),
        None => Ok(()),
    }
}
