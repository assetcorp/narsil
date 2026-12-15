use std::sync::Arc;

use super::Durable;
use super::backing::Backing;
use super::build::{embedding_failure, recovery_failure};
use super::checkpoint::write_checkpoint_locked;
use super::metadata::config_of;
use super::recover::recover_index;
use crate::durability::checkpoint_files::metadata_key;
use crate::engine::EngineInner;
use crate::engine::index::IndexState;
use crate::engine::index_lifecycle::{ClosedEntry, ClosedIndex};
use crate::engine::query_suggestions::stored_state::SuggestionState;
use crate::engine::registration::recover_requirement;
use crate::engine::sync::closed::{ClosedSync, stored_sync_state};
use crate::engine::sync::sync_is_on;
use crate::error::Result;
use crate::format::envelope::MAX_FILE_BYTES;
use crate::format::metadata::{IndexMetadata, read_metadata_file};

impl Durable {
    pub(crate) fn reopen_index(
        &self,
        engine: &EngineInner,
        name: &str,
    ) -> Result<Option<Arc<IndexState>>> {
        recover_index(engine, &self.backing, self.limits, name)
    }

    pub(crate) fn checkpoint_for_close(&self, index: &IndexState) -> Result<()> {
        match index.log() {
            Some(log) => write_checkpoint_locked(index, log, None),
            None => Ok(()),
        }
    }

    pub(crate) fn release_logs(&self, name: &str) -> Result<()> {
        match &self.backing {
            Backing::Log(store) => store.inner.close_index_logs(name),
            Backing::Snapshot(_) => Ok(()),
        }
    }

    pub(crate) fn stored_metadata(&self, name: &str) -> Result<Option<IndexMetadata>> {
        let files = self.backing.files();
        let Some(bytes) = files.read_within(&metadata_key(name), MAX_FILE_BYTES)? else {
            return Ok(None);
        };
        Ok(Some(read_metadata_file(&bytes)?.1))
    }

    pub(crate) fn recover_closed(&self, engine: &Arc<EngineInner>) -> Result<()> {
        for name in self.backing.index_names()? {
            let Some(metadata) = self.stored_metadata(&name)? else {
                continue;
            };
            let config = config_of(&metadata)?;
            let registration = recover_requirement(engine, &name, &config)
                .map_err(|error| embedding_failure(&metadata, error))?;
            let closed = ClosedIndex {
                config: Arc::new(config),
                document_count: metadata.document_count.unwrap_or(0),
                saved_bytes: metadata.saved_bytes,
                partition_count: usize::try_from(metadata.partition_count).unwrap_or(usize::MAX),
                language: metadata.language.clone(),
                suggestions: Arc::new(
                    SuggestionState::from_metadata(&metadata)
                        .map_err(|error| recovery_failure(&metadata, error))?,
                ),
                sync_on: sync_is_on(&metadata),
                sync: ClosedSync::new(stored_sync_state(&metadata)),
            };
            engine
                .lifecycle
                .record_closed(&name, ClosedEntry::new(closed, 0, registration));
        }
        self.schedule.start(engine);
        Ok(())
    }
}
