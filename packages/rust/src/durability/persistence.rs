use std::collections::BTreeMap;
use std::path::Path;
use std::sync::RwLock;

use crate::adapters::AdapterError;
use crate::error::{ErrorCode, NarsilError, Result};
use crate::format::envelope::MAX_FILE_BYTES;

use super::files::DurableDirectory;

pub trait PersistenceAdapter: Send + Sync {
    fn save(&self, key: &str, data: &[u8]) -> std::result::Result<(), AdapterError>;

    fn load(&self, key: &str) -> std::result::Result<Option<Vec<u8>>, AdapterError>;

    fn delete(&self, key: &str) -> std::result::Result<(), AdapterError>;

    fn list(&self, prefix: &str) -> std::result::Result<Vec<String>, AdapterError>;

    fn save_if_absent(
        &self,
        _key: &str,
        _data: &[u8],
    ) -> Option<std::result::Result<bool, AdapterError>> {
        None
    }

    fn offers_save_if_absent(&self) -> bool {
        false
    }

    fn directory(&self) -> Option<&Path> {
        None
    }
}

#[derive(Debug, Default)]
pub struct MemoryPersistence {
    entries: RwLock<BTreeMap<String, Vec<u8>>>,
}

impl MemoryPersistence {
    pub fn new() -> MemoryPersistence {
        MemoryPersistence::default()
    }
}

fn poisoned() -> AdapterError {
    Box::new(NarsilError::new(
        ErrorCode::PERSISTENCE_SAVE_FAILED,
        "A thread failed while it held the memory store",
    ))
}

impl PersistenceAdapter for MemoryPersistence {
    fn save(&self, key: &str, data: &[u8]) -> std::result::Result<(), AdapterError> {
        self.entries
            .write()
            .map_err(|_| poisoned())?
            .insert(key.to_string(), data.to_vec());
        Ok(())
    }

    fn load(&self, key: &str) -> std::result::Result<Option<Vec<u8>>, AdapterError> {
        Ok(self
            .entries
            .read()
            .map_err(|_| poisoned())?
            .get(key)
            .cloned())
    }

    fn delete(&self, key: &str) -> std::result::Result<(), AdapterError> {
        self.entries.write().map_err(|_| poisoned())?.remove(key);
        Ok(())
    }

    fn list(&self, prefix: &str) -> std::result::Result<Vec<String>, AdapterError> {
        Ok(self
            .entries
            .read()
            .map_err(|_| poisoned())?
            .range(prefix.to_string()..)
            .take_while(|(key, _)| key.starts_with(prefix))
            .map(|(key, _)| key.clone())
            .collect())
    }

    fn save_if_absent(
        &self,
        key: &str,
        data: &[u8],
    ) -> Option<std::result::Result<bool, AdapterError>> {
        let mut entries = match self.entries.write() {
            Ok(entries) => entries,
            Err(_) => return Some(Err(poisoned())),
        };
        if entries.contains_key(key) {
            return Some(Ok(false));
        }
        entries.insert(key.to_string(), data.to_vec());
        Some(Ok(true))
    }

    fn offers_save_if_absent(&self) -> bool {
        true
    }
}

pub struct FilesystemPersistence {
    directory: DurableDirectory,
}

impl FilesystemPersistence {
    pub fn new(directory: impl AsRef<Path>) -> Result<FilesystemPersistence> {
        let directory = directory.as_ref();
        if directory.to_string_lossy().trim().is_empty() {
            return Err(NarsilError::new(
                ErrorCode::PERSISTENCE_SAVE_FAILED,
                "Filesystem persistence requires a non-empty directory path",
            ));
        }
        Ok(FilesystemPersistence {
            directory: DurableDirectory::new(directory)?,
        })
    }
}

fn boxed(error: NarsilError) -> AdapterError {
    Box::new(error)
}

impl PersistenceAdapter for FilesystemPersistence {
    fn save(&self, key: &str, data: &[u8]) -> std::result::Result<(), AdapterError> {
        self.directory.write_atomic(key, &[data]).map_err(boxed)
    }

    fn load(&self, key: &str) -> std::result::Result<Option<Vec<u8>>, AdapterError> {
        self.directory
            .read_within(key, MAX_FILE_BYTES)
            .map_err(boxed)
    }

    fn delete(&self, key: &str) -> std::result::Result<(), AdapterError> {
        self.directory.remove(key).map_err(boxed)
    }

    fn list(&self, prefix: &str) -> std::result::Result<Vec<String>, AdapterError> {
        self.directory.list(prefix).map_err(boxed)
    }

    fn save_if_absent(
        &self,
        key: &str,
        data: &[u8],
    ) -> Option<std::result::Result<bool, AdapterError>> {
        Some(self.directory.write_if_absent(key, data).map_err(boxed))
    }

    fn offers_save_if_absent(&self) -> bool {
        true
    }

    fn directory(&self) -> Option<&Path> {
        Some(self.directory.root())
    }
}
