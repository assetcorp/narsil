mod layout;
mod merge;
mod spooled;

use std::collections::HashMap;
use std::io::Write;

use crate::engine::durable::archive::ArchiveCheckpoint;
use crate::engine::export::write::write_document_export;
use crate::error::Result;
use crate::format::index_configuration::decode_index_configuration;
use crate::format::manifest::SegmentManifest;
use crate::value::Value;
use layout::ArchivePart;
use spooled::SpooledFiles;

pub use merge::BackupArchivePartition;
pub use spooled::BackupFileReader;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BackupArchiveFile {
    pub partition: usize,
    pub listed: usize,
    pub bytes: u64,
}

pub struct BackupArchive {
    config: Vec<u8>,
    manifest_bytes: Vec<u8>,
    manifest: SegmentManifest,
    keys: Vec<String>,
    files: Vec<BackupArchiveFile>,
    parts: Vec<ArchivePart>,
    length: u64,
}

impl BackupArchive {
    pub fn files(&self) -> &[BackupArchiveFile] {
        &self.files
    }

    pub fn byte_length(&self) -> u64 {
        self.length
    }

    pub fn read_at(
        &self,
        offset: u64,
        buffer: &mut [u8],
        read: &BackupFileReader,
    ) -> Result<usize> {
        layout::read_parts(&self.parts, offset, buffer, read)
    }

    pub fn write_document_export(
        &self,
        epoch: &str,
        read: BackupFileReader,
        out: &mut dyn Write,
    ) -> Result<()> {
        let (_, mut configuration) = decode_index_configuration(&self.config)?;
        configuration.insert("syncEpoch", Value::from(epoch));
        let positions: HashMap<String, (usize, u64)> = self
            .keys
            .iter()
            .zip(&self.files)
            .enumerate()
            .map(|(position, (key, file))| (key.clone(), (position, file.bytes)))
            .collect();
        let mut manifest = self.manifest.clone();
        manifest
            .partitions
            .sort_by_key(|partition| partition.partition_id);
        let checkpoint = ArchiveCheckpoint::over_store(
            Box::new(SpooledFiles { positions, read }),
            self.manifest_bytes.clone(),
            manifest,
            Some(epoch.to_string()),
        );
        write_document_export(&configuration, &checkpoint, out)
    }
}
