use std::fmt;

use narsil::{Map, NarsilError, Value};

pub mod codes {
    pub const TRANSPORT_CONNECT_FAILED: &str = "TRANSPORT_CONNECT_FAILED";
    pub const TRANSPORT_TIMEOUT: &str = "TRANSPORT_TIMEOUT";
    pub const TRANSPORT_MESSAGE_TOO_LARGE: &str = "TRANSPORT_MESSAGE_TOO_LARGE";
    pub const TRANSPORT_DECODE_FAILED: &str = "TRANSPORT_DECODE_FAILED";
    pub const TRANSPORT_PEER_UNAVAILABLE: &str = "TRANSPORT_PEER_UNAVAILABLE";
    pub const NODE_NOT_READY: &str = "NODE_NOT_READY";
    pub const CONFIG_INVALID: &str = "CONFIG_INVALID";
    pub const INTERNAL_ERROR: &str = "INTERNAL_ERROR";
    pub const PERSISTENCE_SAVE_FAILED: &str = "PERSISTENCE_SAVE_FAILED";
    pub const COORDINATOR_UNAVAILABLE: &str = "COORDINATOR_UNAVAILABLE";
    pub const COORDINATOR_AUTH_FAILED: &str = "COORDINATOR_AUTH_FAILED";
    pub const NODE_NOT_CONTROLLER: &str = "NODE_NOT_CONTROLLER";
    pub const NODE_VERSION_INCOMPATIBLE: &str = "NODE_VERSION_INCOMPATIBLE";
    pub const NODE_NOT_JOINED: &str = "NODE_NOT_JOINED";
    pub const NODE_ALREADY_JOINED: &str = "NODE_ALREADY_JOINED";
    pub const CLUSTER_OPERATION_UNSUPPORTED: &str = "CLUSTER_OPERATION_UNSUPPORTED";
    pub const CONTROLLER_METADATA_INVALID: &str = "CONTROLLER_METADATA_INVALID";
    pub const ALLOCATION_INVALID_CONFIG: &str = "ALLOCATION_INVALID_CONFIG";
    pub const ALLOCATION_NO_DATA_NODES: &str = "ALLOCATION_NO_DATA_NODES";
    pub const ALLOCATION_FAILED: &str = "ALLOCATION_FAILED";
    pub const PARTITION_REBALANCING_BACKPRESSURE: &str = "PARTITION_REBALANCING_BACKPRESSURE";
    pub const REPLICATION_LOG_FULL: &str = "REPLICATION_LOG_FULL";
    pub const REPLICATION_ENTRY_CORRUPT: &str = "REPLICATION_ENTRY_CORRUPT";
    pub const REPLICATION_ENTRY_INVALID: &str = "REPLICATION_ENTRY_INVALID";
    pub const REPLICATION_TERM_MISMATCH: &str = "REPLICATION_TERM_MISMATCH";
    pub const REPLICATION_SYNC_FAILED: &str = "REPLICATION_SYNC_FAILED";
    pub const REPLICATION_ROLLBACK_FAILED: &str = "REPLICATION_ROLLBACK_FAILED";
    pub const REPLICATION_OUTCOME_UNKNOWN: &str = "REPLICATION_OUTCOME_UNKNOWN";
    pub const REPLICATION_WRITE_CONFLICT: &str = "REPLICATION_WRITE_CONFLICT";
    pub const REPLICATION_INSYNC_REMOVAL_FAILED: &str = "REPLICATION_INSYNC_REMOVAL_FAILED";
    pub const PARTITION_NOT_PRIMARY: &str = "PARTITION_NOT_PRIMARY";
    pub const PARTITION_UNASSIGNED: &str = "PARTITION_UNASSIGNED";
    pub const INSUFFICIENT_REPLICAS: &str = "INSUFFICIENT_REPLICAS";
    pub const INDEX_NOT_FOUND: &str = "INDEX_NOT_FOUND";
    pub const INDEX_ALREADY_EXISTS: &str = "INDEX_ALREADY_EXISTS";
    pub const BM25_NOT_READY: &str = "BM25_NOT_READY";
    pub const INDEX_ORPHANED: &str = "INDEX_ORPHANED";
    pub const CLUSTER_WRITE_BLOCKED: &str = "CLUSTER_WRITE_BLOCKED";
    pub const TOO_MANY_REQUESTS: &str = "TOO_MANY_REQUESTS";
    pub const SYNC_DURABILITY_REQUIRED: &str = "SYNC_DURABILITY_REQUIRED";
    pub const SYNC_BACKUP_STORE_REQUIRED: &str = "SYNC_BACKUP_STORE_REQUIRED";
    pub const SYNC_NOT_READY: &str = "SYNC_NOT_READY";
    pub const CHANGES_DURABILITY_REQUIRED: &str = "CHANGES_DURABILITY_REQUIRED";
    pub const CHANGES_BACKUP_STORE_REQUIRED: &str = "CHANGES_BACKUP_STORE_REQUIRED";
    pub const CHANGES_NOT_READY: &str = "CHANGES_NOT_READY";
    pub const SYNC_NOT_ENABLED: &str = "SYNC_NOT_ENABLED";
    pub const CHANGES_NOT_ENABLED: &str = "CHANGES_NOT_ENABLED";
    pub const SYNC_SNAPSHOT_PREPARING: &str = "SYNC_SNAPSHOT_PREPARING";
    pub const CHANGES_EXPORT_PREPARING: &str = "CHANGES_EXPORT_PREPARING";
    pub const QUERY_ROUTING_FAILED: &str = "QUERY_ROUTING_FAILED";
    pub const QUERY_NO_ACTIVE_REPLICA: &str = "QUERY_NO_ACTIVE_REPLICA";
    pub const QUERY_NODE_TIMEOUT: &str = "QUERY_NODE_TIMEOUT";
    pub const QUERY_PARTIAL_FAILURE: &str = "QUERY_PARTIAL_FAILURE";
    pub const SEARCH_INVALID_FIELD: &str = "SEARCH_INVALID_FIELD";
    pub const SEARCH_INVALID_FILTER: &str = "SEARCH_INVALID_FILTER";
    pub const SEARCH_INVALID_MODE: &str = "SEARCH_INVALID_MODE";
    pub const SEARCH_INVALID_CURSOR: &str = "SEARCH_INVALID_CURSOR";
    pub const SEARCH_RESULT_WINDOW_EXCEEDED: &str = "SEARCH_RESULT_WINDOW_EXCEEDED";
    pub const SEARCH_WORK_CAP_EXCEEDED: &str = "SEARCH_WORK_CAP_EXCEEDED";
    pub const SEARCH_INVALID_PHRASE: &str = "SEARCH_INVALID_PHRASE";
    pub const SEARCH_PHRASE_NOT_READY: &str = "SEARCH_PHRASE_NOT_READY";
    pub const SEARCH_CONTEXT_MISSING: &str = "SEARCH_CONTEXT_MISSING";
    pub const MULTI_SEARCH_NOT_READY: &str = "MULTI_SEARCH_NOT_READY";
    pub const VECTOR_DIMENSION_MISMATCH: &str = "VECTOR_DIMENSION_MISMATCH";
    pub const ANALYSIS_GENERATION_MISSING: &str = "ANALYSIS_GENERATION_MISSING";
    pub const RERANK_CONFIG_INVALID: &str = "RERANK_CONFIG_INVALID";
    pub const DOC_VALIDATION_FAILED: &str = "DOC_VALIDATION_FAILED";
    pub const DOC_ALREADY_EXISTS: &str = "DOC_ALREADY_EXISTS";
    pub const SNAPSHOT_SYNC_REQUEST_INVALID: &str = "SNAPSHOT_SYNC_REQUEST_INVALID";
    pub const SNAPSHOT_SYNC_ALLOCATION_UNAVAILABLE: &str = "SNAPSHOT_SYNC_ALLOCATION_UNAVAILABLE";
    pub const SNAPSHOT_SYNC_UNAUTHORIZED: &str = "SNAPSHOT_SYNC_UNAUTHORIZED";
    pub const SNAPSHOT_SYNC_NOT_ASSIGNED: &str = "SNAPSHOT_SYNC_NOT_ASSIGNED";
    pub const SNAPSHOT_SYNC_INDEX_NOT_FOUND: &str = "SNAPSHOT_SYNC_INDEX_NOT_FOUND";
    pub const SNAPSHOT_SYNC_CAPACITY_EXHAUSTED: &str = "SNAPSHOT_SYNC_CAPACITY_EXHAUSTED";
    pub const SNAPSHOT_SYNC_SNAPSHOT_FAILED: &str = "SNAPSHOT_SYNC_SNAPSHOT_FAILED";
    pub const SNAPSHOT_SYNC_SCHEMA_UNAVAILABLE: &str = "SNAPSHOT_SYNC_SCHEMA_UNAVAILABLE";
    pub const SNAPSHOT_SYNC_NO_TARGETS: &str = "SNAPSHOT_SYNC_NO_TARGETS";
    pub const SNAPSHOT_SYNC_TRANSPORT_FAILED: &str = "SNAPSHOT_SYNC_TRANSPORT_FAILED";
    pub const SNAPSHOT_SYNC_TIMEOUT: &str = "SNAPSHOT_SYNC_TIMEOUT";
    pub const SNAPSHOT_SYNC_DECODE_FAILED: &str = "SNAPSHOT_SYNC_DECODE_FAILED";
    pub const SNAPSHOT_SYNC_FRAME_INVALID: &str = "SNAPSHOT_SYNC_FRAME_INVALID";
    pub const SNAPSHOT_SYNC_CHUNK_MISSING: &str = "SNAPSHOT_SYNC_CHUNK_MISSING";
    pub const SNAPSHOT_SYNC_HEADER_INVALID: &str = "SNAPSHOT_SYNC_HEADER_INVALID";
    pub const SNAPSHOT_SYNC_HEADER_MISMATCH: &str = "SNAPSHOT_SYNC_HEADER_MISMATCH";
    pub const SNAPSHOT_SYNC_CHUNK_OUT_OF_ORDER: &str = "SNAPSHOT_SYNC_CHUNK_OUT_OF_ORDER";
    pub const SNAPSHOT_SYNC_CHUNK_OVERFLOW: &str = "SNAPSHOT_SYNC_CHUNK_OVERFLOW";
    pub const SNAPSHOT_SYNC_CHUNK_SIZE_EXCEEDED: &str = "SNAPSHOT_SYNC_CHUNK_SIZE_EXCEEDED";
    pub const SNAPSHOT_SYNC_END_MISSING: &str = "SNAPSHOT_SYNC_END_MISSING";
    pub const SNAPSHOT_SYNC_CHECKSUM_MISMATCH: &str = "SNAPSHOT_SYNC_CHECKSUM_MISMATCH";
    pub const SNAPSHOT_SYNC_PRIMARY_ERROR: &str = "SNAPSHOT_SYNC_PRIMARY_ERROR";
    pub const SNAPSHOT_SYNC_RESTORE_FAILED: &str = "SNAPSHOT_SYNC_RESTORE_FAILED";
    pub const NODE_BOOTSTRAP_FAILED: &str = "NODE_BOOTSTRAP_FAILED";
    pub const NODE_COPY_MISSING: &str = "NODE_COPY_MISSING";
    pub const ANALYSIS_REBUILD_MEMORY_EXCEEDED: &str = "ANALYSIS_REBUILD_MEMORY_EXCEEDED";
    pub const LANGUAGE_NOT_SUPPORTED: &str = "LANGUAGE_NOT_SUPPORTED";
    pub const ANALYSIS_CHANGE_REPLACED: &str = "ANALYSIS_CHANGE_REPLACED";
    pub const ANALYSIS_CHANGE_NOT_READY: &str = "ANALYSIS_CHANGE_NOT_READY";
    pub const BACKUP_NOT_FOUND: &str = "BACKUP_NOT_FOUND";
    pub const BACKUP_ALREADY_EXISTS: &str = "BACKUP_ALREADY_EXISTS";
    pub const BACKUP_DAMAGED: &str = "BACKUP_DAMAGED";
    pub const BACKUP_DURABILITY_REQUIRED: &str = "BACKUP_DURABILITY_REQUIRED";
    pub const BACKUP_IN_PROGRESS: &str = "BACKUP_IN_PROGRESS";
    pub const BACKUP_STORE_CLAIMED: &str = "BACKUP_STORE_CLAIMED";
    pub const BACKUP_NOT_READY: &str = "BACKUP_NOT_READY";
    pub const BACKUP_STORE_NOT_CONFIGURED: &str = "BACKUP_STORE_NOT_CONFIGURED";
    pub const PERSISTENCE_LOAD_FAILED: &str = "PERSISTENCE_LOAD_FAILED";
}

#[derive(Debug, Clone, PartialEq)]
pub struct ClusterError {
    code: String,
    message: String,
    details: Map,
}

impl ClusterError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> ClusterError {
        ClusterError {
            code: code.into(),
            message: message.into(),
            details: Map::new(),
        }
    }

    pub fn with_detail(mut self, key: &str, value: Value) -> ClusterError {
        self.details.insert(key, value);
        self
    }

    pub fn code(&self) -> &str {
        &self.code
    }

    pub fn message(&self) -> &str {
        &self.message
    }

    pub fn details(&self) -> &Map {
        &self.details
    }
}

impl fmt::Display for ClusterError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for ClusterError {}

impl From<NarsilError> for ClusterError {
    fn from(error: NarsilError) -> ClusterError {
        ClusterError {
            code: error.spec_code().to_string(),
            message: error.message().to_string(),
            details: error.details().cloned().unwrap_or_default(),
        }
    }
}

pub type ClusterResult<T> = Result<T, ClusterError>;
