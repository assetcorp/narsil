use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use super::backing::Backing;
use super::config::CheckpointLimits;
use super::metadata::metadata_of;
use super::saved_size::SavedSize;
use crate::durability::log_segment::LogWrite;
use crate::durability::store::DurabilityStore;
use crate::engine::index::IndexState;
use crate::error::{NarsilError, Result};
use crate::format::metadata::IndexMetadata;
use crate::format::wal::Operation;
use crate::value::{Map, encode_document};

pub(crate) struct IndexLog {
    backing: Backing,
    index_name: String,
    limits: CheckpointLimits,
    recorded: Mutex<IndexMetadata>,
    applied: Mutex<BTreeMap<u32, u64>>,
    unsaved_writes: AtomicU64,
    saved: Mutex<SavedSize>,
}

pub(crate) struct LogFailure {
    pub(crate) error: NarsilError,
    pub(crate) doc_ids: Vec<String>,
}

impl IndexLog {
    pub(crate) fn new(
        backing: Backing,
        recorded: IndexMetadata,
        limits: CheckpointLimits,
    ) -> IndexLog {
        if let Backing::Log(store) = &backing {
            store.note_metadata(&recorded.index_name, &recorded);
        }
        IndexLog {
            backing,
            index_name: recorded.index_name.clone(),
            limits,
            recorded: Mutex::new(recorded),
            applied: Mutex::new(BTreeMap::new()),
            unsaved_writes: AtomicU64::new(0),
            saved: Mutex::new(SavedSize::default()),
        }
    }

    pub(crate) fn records_previous_documents(&self) -> bool {
        matches!(self.backing, Backing::Log(_))
            && self
                .recorded
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .records_previous_documents()
    }

    pub(crate) fn backing(&self) -> &Backing {
        &self.backing
    }

    pub(crate) fn record_saved(&self, saved: SavedSize) {
        *self
            .saved
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = saved;
    }

    pub(crate) fn saved_size(&self) -> SavedSize {
        self.saved
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }

    pub(crate) fn log_bytes(&self) -> Option<u64> {
        self.log_store().map(|store| {
            store
                .inner
                .directory
                .log_bytes()
                .index_bytes(&self.index_name)
        })
    }

    pub(crate) fn partition_log_bytes(&self, partition_id: u32) -> Option<u64> {
        self.log_store().map(|store| {
            store
                .inner
                .directory
                .log_bytes()
                .partition_bytes(&self.index_name, partition_id)
        })
    }

    pub(crate) fn log_store(&self) -> Option<&Arc<DurabilityStore>> {
        match &self.backing {
            Backing::Log(store) => Some(store),
            Backing::Snapshot(_) => None,
        }
    }

    pub(crate) fn limits(&self) -> CheckpointLimits {
        self.limits
    }

    pub(crate) fn remember(&self, metadata: IndexMetadata) {
        if let Backing::Log(store) = &self.backing {
            store.note_metadata(&self.index_name, &metadata);
        }
        *self
            .recorded
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = metadata;
    }

    pub(crate) fn recorded_capture(&self) -> (Option<String>, bool) {
        let recorded = self
            .recorded
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let epoch = recorded
            .captures_changes()
            .then(|| recorded.sync_epoch.clone())
            .flatten();
        (epoch, recorded.records_previous_documents())
    }

    pub(crate) fn metadata(&self, index: &IndexState) -> IndexMetadata {
        let recorded = self
            .recorded
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        metadata_of(index, &recorded)
    }

    pub(crate) fn write_metadata(&self, index: &IndexState) -> Result<()> {
        self.write_recorded(self.metadata(index))
    }

    pub(crate) fn write_recorded(&self, metadata: IndexMetadata) -> Result<()> {
        self.backing.write_metadata(&metadata)?;
        self.remember(metadata);
        Ok(())
    }

    pub(crate) fn resume_after(&self, checkpoint: &[(u32, u64)]) {
        let mut applied = self
            .applied
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        for &(partition_id, seq_no) in checkpoint {
            if seq_no > 0 {
                applied.insert(partition_id, seq_no);
            }
        }
    }

    pub(crate) fn applied_seq_nos(&self) -> BTreeMap<u32, u64> {
        self.applied
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }

    pub(crate) fn unsaved_writes(&self) -> u64 {
        self.unsaved_writes.load(Ordering::Acquire)
    }

    pub(crate) fn checkpointed(&self) {
        self.unsaved_writes.store(0, Ordering::Release);
    }

    pub(crate) fn count_applied(&self, partition: u32, writes: u64) {
        let mut applied = self
            .applied
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let seq_no = applied.entry(partition).or_insert(0);
        *seq_no = seq_no.saturating_add(writes);
        self.unsaved_writes.fetch_add(writes, Ordering::AcqRel);
    }
}

pub(crate) struct PendingLog<'a> {
    log: Option<&'a IndexLog>,
    records_previous_documents: bool,
    partitions: BTreeMap<u32, (Vec<LogWrite>, Vec<String>)>,
}

pub(crate) type PreviousDocument = Option<Option<Vec<u8>>>;

impl<'a> PendingLog<'a> {
    pub(crate) fn begin(log: Option<&'a IndexLog>) -> Result<PendingLog<'a>> {
        if let Some(log) = log
            && let Some(error) = log.backing.fatal_error()
        {
            return Err(error);
        }
        Ok(PendingLog {
            log,
            records_previous_documents: log.is_some_and(IndexLog::records_previous_documents),
            partitions: BTreeMap::new(),
        })
    }

    pub(crate) fn inserted_previous(&self) -> PreviousDocument {
        self.records_previous_documents.then_some(None)
    }

    pub(crate) fn previous_of(&self, index: &IndexState, id: &str) -> Result<PreviousDocument> {
        if !self.records_previous_documents {
            return Ok(None);
        }
        match index.full_document(id)? {
            Some(document) => Ok(Some(Some(encode_document(&document)?))),
            None => Ok(Some(None)),
        }
    }

    pub(crate) fn encode(&self, document: &Map) -> Result<Option<Vec<u8>>> {
        match self.log {
            Some(log) if matches!(log.backing, Backing::Log(_)) => {
                encode_document(document).map(Some)
            }
            _ => Ok(None),
        }
    }

    fn push(&mut self, partition: u32, doc_id: &str, write: LogWrite) {
        let (writes, doc_ids) = self.partitions.entry(partition).or_default();
        writes.push(write);
        doc_ids.push(doc_id.to_string());
    }

    pub(crate) fn record_index(
        &mut self,
        partition: u32,
        doc_id: &str,
        document: Option<Vec<u8>>,
        previous_document: PreviousDocument,
    ) {
        if self.log.is_none() {
            return;
        }
        let write = LogWrite {
            operation: Operation::Index,
            document_id: doc_id.to_string(),
            document,
            previous_document,
        };
        self.push(partition, doc_id, write);
    }

    pub(crate) fn record_delete(
        &mut self,
        partition: u32,
        doc_id: &str,
        previous_document: PreviousDocument,
    ) {
        if self.log.is_none() {
            return;
        }
        let write = LogWrite {
            operation: Operation::Delete,
            document_id: doc_id.to_string(),
            document: None,
            previous_document,
        };
        self.push(partition, doc_id, write);
    }

    pub(crate) fn append(self) -> AppendedLog<'a> {
        let mut appended = AppendedLog {
            log: self.log,
            waits: Vec::new(),
            failures: Vec::new(),
        };
        let Some(log) = self.log else {
            return appended;
        };
        for (partition, (writes, doc_ids)) in self.partitions {
            let store = match &log.backing {
                Backing::Log(store) => store,
                Backing::Snapshot(_) => {
                    log.count_applied(partition, writes.len() as u64);
                    continue;
                }
            };
            match store.append(&log.index_name, partition, writes) {
                Ok(done) => appended.waits.push((partition, done.last_seq_no, doc_ids)),
                Err(error) => appended.failures.push(LogFailure { error, doc_ids }),
            }
        }
        appended
    }
}

pub(crate) struct AppendedLog<'a> {
    log: Option<&'a IndexLog>,
    waits: Vec<(u32, u64, Vec<String>)>,
    failures: Vec<LogFailure>,
}

impl AppendedLog<'_> {
    pub(crate) fn wait(self) -> Vec<LogFailure> {
        let mut failures = self.failures;
        let Some(Backing::Log(store)) = self.log.map(|log| &log.backing) else {
            return failures;
        };
        let Some(log) = self.log else {
            return failures;
        };
        for (partition, seq_no, doc_ids) in self.waits {
            if let Err(error) = store.wait_durable(&log.index_name, partition, seq_no) {
                failures.push(LogFailure { error, doc_ids });
            }
        }
        failures
    }

    pub(crate) fn wait_for_one(self) -> Result<()> {
        match self.wait().into_iter().next() {
            Some(failure) => Err(failure.error),
            None => Ok(()),
        }
    }
}
