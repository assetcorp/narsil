use std::collections::BTreeSet;
use std::sync::Arc;

use super::build_record::new_build_id;
use super::constants::{QUERY_HISTORY_FOLDER, RESTORE_STAGING_INFIX};
use super::history_files::{
    HistoryRead, history_files_of, read_history_file, remove_history_folder, restore_staging_prefix,
};
use super::host::{HistoryFilesRef, SuggestionsHost};
use crate::durability::checkpoint_store::{AdapterStore, CheckpointStore};
use crate::durability::persistence::MemoryPersistence;
use crate::engine::{EngineInner, Narsil};
use crate::error::Result;

enum HistorySource {
    Engine(Arc<EngineInner>),
    Store(AdapterStore),
}

pub struct HistoryFiles {
    source: HistorySource,
}

impl HistoryFiles {
    pub fn of_engine(engine: &Narsil) -> HistoryFiles {
        HistoryFiles {
            source: HistorySource::Engine(Arc::clone(&engine.inner)),
        }
    }

    pub fn in_memory() -> HistoryFiles {
        HistoryFiles {
            source: HistorySource::Store(AdapterStore::new(Arc::new(MemoryPersistence::new()))),
        }
    }

    pub fn files(&self) -> HistoryFilesRef<'_> {
        match &self.source {
            HistorySource::Engine(engine) => engine.files(),
            HistorySource::Store(store) => HistoryFilesRef::new(store),
        }
    }

    fn store(&self) -> &dyn CheckpointStore {
        self.files().store()
    }

    pub fn read(&self, key: &str) -> Result<Option<Vec<u8>>> {
        Ok(match read_history_file(self.store(), key)? {
            HistoryRead::Bytes(bytes) => Some(bytes),
            HistoryRead::Missing | HistoryRead::TooLong => None,
        })
    }

    pub fn write(&self, key: &str, bytes: &[u8]) -> Result<()> {
        self.store().write_commit(key, bytes)
    }

    pub fn remove(&self, key: &str) -> Result<()> {
        self.store().remove(key)
    }

    pub fn day_file_keys(&self, index_name: &str) -> Result<Vec<String>> {
        let mut keys: Vec<String> = history_files_of(self.store(), index_name)?
            .into_iter()
            .map(|file| file.key)
            .collect();
        keys.sort();
        Ok(keys)
    }

    pub fn index_names(&self) -> Result<Vec<String>> {
        let prefix = format!("{QUERY_HISTORY_FOLDER}/");
        let mut names = BTreeSet::new();
        for key in self.store().list(&prefix)? {
            let Some(rest) = key.strip_prefix(&prefix) else {
                continue;
            };
            if let Some((name, _)) = rest.split_once('/')
                && !name.is_empty()
                && !rest.starts_with(RESTORE_STAGING_INFIX)
            {
                names.insert(name.to_string());
            }
        }
        Ok(names.into_iter().collect())
    }

    pub fn remove_history_folder(&self, index_name: &str) -> Result<()> {
        remove_history_folder(self.store(), index_name)
    }

    pub fn staging_prefix() -> Result<String> {
        Ok(restore_staging_prefix(&new_build_id()?))
    }
}
