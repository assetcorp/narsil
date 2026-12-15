use crate::filters::Filter;
use crate::value::Map;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct ChangePosition {
    pub partition_id: u32,
    pub seq_no: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ChangeType {
    Put,
    Insert,
    Update,
    Remove,
}

impl ChangeType {
    pub fn as_str(self) -> &'static str {
        match self {
            ChangeType::Put => "put",
            ChangeType::Insert => "insert",
            ChangeType::Update => "update",
            ChangeType::Remove => "remove",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Change {
    pub seq_no: u64,
    pub change_type: ChangeType,
    pub document_id: String,
    pub document: Option<Map>,
    pub previous_document: Option<Map>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct ChangesRequest {
    pub epoch: Option<String>,
    pub positions: Option<Vec<ChangePosition>>,
    pub filter: Option<Filter>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ChangesSubscribed {
    pub epoch: String,
    pub partition_count: u32,
    pub positions: Vec<ChangePosition>,
    pub heads: Vec<ChangePosition>,
    pub bytes_behind: u64,
    pub previous_document: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ChangeGroup {
    pub partition_id: u32,
    pub changes: Vec<Change>,
    pub scanned_seq_no: u64,
    pub scanned_bytes: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ResyncReason {
    Epoch,
    History,
    Ahead,
}

impl ResyncReason {
    pub fn as_str(self) -> &'static str {
        match self {
            ResyncReason::Epoch => "epoch",
            ResyncReason::History => "history",
            ResyncReason::Ahead => "ahead",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum ChangesEvent {
    Subscribed(ChangesSubscribed),
    Changes(ChangeGroup),
    Resync(ResyncReason),
}
