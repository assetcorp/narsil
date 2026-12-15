use std::path::PathBuf;

use super::backing::Backing;
use crate::durability::checkpoint_store::{CheckpointStore, read_listed_payload};
use crate::durability::restore::RestoreStaging;
use crate::error::Result;
use crate::format::envelope::ENVELOPE_VERSION_BYTE;
use crate::format::manifest_refs::FileRef;

pub(crate) trait CheckpointSource {
    fn read_listed(
        &self,
        file: &FileRef,
        what: &str,
        version: u8,
        allows_compression: bool,
    ) -> Result<Vec<u8>>;

    fn path_of(&self, key: &str) -> Result<Option<PathBuf>>;

    fn paged_path_of(&self, key: &str) -> Result<Option<PathBuf>> {
        self.path_of(key)
    }

    fn envelope_version(&self, key: &str) -> Result<Option<u8>>;

    fn source_for_a_later_read(&self) -> Option<Box<dyn CheckpointSource + Send>>;
}

impl CheckpointSource for Backing {
    fn read_listed(
        &self,
        file: &FileRef,
        what: &str,
        version: u8,
        allows_compression: bool,
    ) -> Result<Vec<u8>> {
        Backing::read_listed(self, file, what, version, allows_compression)
    }

    fn path_of(&self, key: &str) -> Result<Option<PathBuf>> {
        Backing::path_of(self, key)
    }

    fn envelope_version(&self, key: &str) -> Result<Option<u8>> {
        if Backing::path_of(self, key)?.is_none() {
            return Ok(None);
        }
        let byte = self.files().read_range(key, ENVELOPE_VERSION_BYTE, 1)?;
        Ok(byte.first().copied())
    }

    fn source_for_a_later_read(&self) -> Option<Box<dyn CheckpointSource + Send>> {
        Some(Box::new(self.clone()))
    }
}

pub(crate) enum StagedSource<'a> {
    Directory(&'a RestoreStaging<'a>),
    Memory(&'a dyn CheckpointStore),
}

impl StagedSource<'_> {
    pub(crate) fn store(&self) -> &dyn CheckpointStore {
        match self {
            StagedSource::Directory(staging) => *staging,
            StagedSource::Memory(store) => *store,
        }
    }
}

impl CheckpointSource for StagedSource<'_> {
    fn read_listed(
        &self,
        file: &FileRef,
        what: &str,
        version: u8,
        allows_compression: bool,
    ) -> Result<Vec<u8>> {
        read_listed_payload(self.store(), file, what, version, allows_compression)
    }

    fn path_of(&self, _key: &str) -> Result<Option<PathBuf>> {
        Ok(None)
    }

    fn paged_path_of(&self, key: &str) -> Result<Option<PathBuf>> {
        match self {
            StagedSource::Directory(staging) => staging.staged_path(key),
            StagedSource::Memory(_) => Ok(None),
        }
    }

    fn envelope_version(&self, key: &str) -> Result<Option<u8>> {
        if self.paged_path_of(key)?.is_none() {
            return Ok(None);
        }
        let byte = self.store().read_range(key, ENVELOPE_VERSION_BYTE, 1)?;
        Ok(byte.first().copied())
    }

    fn source_for_a_later_read(&self) -> Option<Box<dyn CheckpointSource + Send>> {
        None
    }
}
