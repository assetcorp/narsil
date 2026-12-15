use crate::engine::constants::REPLICATION_ENTRY_FIXED_OVERHEAD_BYTES;
use crate::error::NarsilError;
use crate::format::wal::{EntryPlace, LogEntry, Operation};
use crate::value::Map;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EntryOperation {
    Index,
    Delete,
}

impl EntryOperation {
    pub(crate) fn logged(self) -> Operation {
        match self {
            EntryOperation::Index => Operation::Index,
            EntryOperation::Delete => Operation::Delete,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReplicatedEntry {
    pub seq_no: u64,
    pub primary_term: u64,
    pub operation: EntryOperation,
    pub document_id: String,
    pub document: Option<Vec<u8>>,
    pub previous_document: Option<Option<Vec<u8>>>,
}

impl ReplicatedEntry {
    pub fn checksum(&self, index: &str, partition: u32) -> u32 {
        let place = EntryPlace {
            seq_no: self.seq_no,
            primary_term: self.primary_term,
            partition_id: partition,
            index_name: index,
        };
        LogEntry::new(
            place,
            self.operation.logged(),
            &self.document_id,
            self.document.clone(),
            self.previous_document.clone(),
        )
        .checksum as u32
    }

    pub fn byte_estimate(&self, index: &str) -> u64 {
        let previous = match &self.previous_document {
            Some(Some(document)) => document.len(),
            _ => 0,
        };
        let document = self.document.as_ref().map_or(0, Vec::len);
        entry_bytes(index, &self.document_id, document, previous)
    }
}

pub(crate) fn entry_bytes(index: &str, document_id: &str, document: usize, previous: usize) -> u64 {
    REPLICATION_ENTRY_FIXED_OVERHEAD_BYTES
        + (index.len() + document_id.len() + document + previous) as u64
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct CopyPosition {
    pub seq_no: u64,
    pub primary_term: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WriteRecord {
    pub seq_no: u64,
    pub primary_term: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HeldTerm {
    Absent,
    Uncovered,
    Held(u64),
}

#[derive(Debug, Clone, PartialEq)]
pub enum PrimaryWrite {
    Insert { document_id: String, document: Map },
    Update { document_id: String, document: Map },
    Remove { document_id: String },
}

impl PrimaryWrite {
    pub(crate) fn document_id(&self) -> &str {
        match self {
            PrimaryWrite::Insert { document_id, .. }
            | PrimaryWrite::Update { document_id, .. }
            | PrimaryWrite::Remove { document_id } => document_id,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PrimaryLimits {
    pub records_previous_documents: bool,
    pub max_entry_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PriorDocument {
    pub document: Vec<u8>,
    pub record: Option<WriteRecord>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PrimaryWritten {
    pub entry: ReplicatedEntry,
    pub prior: Option<PriorDocument>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum PrimaryRefusal {
    Refused(NarsilError),
    EntryTooLarge { bytes: u64 },
}

impl From<NarsilError> for PrimaryRefusal {
    fn from(error: NarsilError) -> PrimaryRefusal {
        PrimaryRefusal::Refused(error)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct PrimaryRun {
    pub outcomes: Vec<std::result::Result<PrimaryWritten, PrimaryRefusal>>,
    pub failure: Option<NarsilError>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct AppliedRun {
    pub applied: usize,
    pub failure: Option<NarsilError>,
}
