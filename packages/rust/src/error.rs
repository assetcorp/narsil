use std::fmt;

use crate::value::{Map, Value};

macro_rules! error_codes {
    ($($(#[$doc:meta])* $name:ident),* $(,)?) => {
        /// The code of a [`NarsilError`], with the same spelling as the error codes of the Narsil specification.
        ///
        /// A program that branches on the cause of a failure matches on this code, because the message
        /// can change between releases while the code stays fixed.
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
        #[non_exhaustive]
        #[allow(non_camel_case_types)]
        pub enum ErrorCode {
            $($(#[$doc])* $name,)*
        }

        impl ErrorCode {
            /// Returns the code as the specification spells it, such as `DOC_NOT_FOUND`.
            pub fn as_str(self) -> &'static str {
                match self {
                    $(ErrorCode::$name => stringify!($name),)*
                }
            }

            /// Returns the code that the specification spells as `name`, or `None` for a name that this crate never raises.
            pub fn from_name(name: &str) -> Option<ErrorCode> {
                match name {
                    $(stringify!($name) => Some(ErrorCode::$name),)*
                    _ => None,
                }
            }
        }
    };
}

error_codes! {
    /// A schema names an unknown type, an option outside its base type, or too many text fields.
    SCHEMA_INVALID_TYPE,
    /// A schema nests deeper than the engine allows.
    SCHEMA_DEPTH_EXCEEDED,
    /// A `vector[n]` field gives a dimension outside the allowed range.
    SCHEMA_INVALID_VECTOR_DIMENSION,
    /// A geopoint value is outside the valid range of latitude and longitude.
    SCHEMA_INVALID_GEOPOINT,
    /// The index holds no document with the requested ID.
    DOC_NOT_FOUND,
    /// The index already holds a document with the requested ID.
    DOC_ALREADY_EXISTS,
    /// A document breaks the schema or a limit of the specification.
    DOC_VALIDATION_FAILED,
    /// The engine holds no index with the requested name.
    INDEX_NOT_FOUND,
    /// The engine already holds an index with the requested name.
    INDEX_ALREADY_EXISTS,
    /// An operation names a closed index that already has the configured number of operations waiting for it.
    INDEX_REOPEN_CAPACITY_EXHAUSTED,
    /// The engine has shut down and refuses new work.
    INSTANCE_SHUT_DOWN,
    /// A write arrived while a rebalance queue was full.
    PARTITION_REBALANCING_BACKPRESSURE,
    /// A worker thread stopped while it held work.
    WORKER_CRASHED,
    /// Every thread slot of the process is in use, so the engine cannot serve another thread until one ends.
    WORKER_BUSY,
    /// A worker thread still held the old index when the engine stopped waiting for it.
    WORKER_TIMEOUT,
    /// A task that the engine runs apart from its caller failed, such as a merge of query history that passed its
    /// memory limit.
    WORKER_ACTION_FAILED,
    /// The engine cannot write a snapshot or log file.
    PERSISTENCE_SAVE_FAILED,
    /// The engine cannot read or decode a snapshot or log file.
    PERSISTENCE_LOAD_FAILED,
    /// The engine cannot delete a persisted file.
    PERSISTENCE_DELETE_FAILED,
    /// A checksum differs from the bytes that it covers.
    PERSISTENCE_CRC_MISMATCH,
    /// A record inside the durable region of the write-ahead log is damaged or missing.
    PERSISTENCE_WAL_CORRUPT,
    /// An fsync returned an error, so the engine acknowledges no write that the fsync covers.
    PERSISTENCE_FSYNC_FAILED,
    /// A backup manifest is damaged.
    BACKUP_DAMAGED,
    /// A cluster primary runs without write-ahead log durability, so it can't take a backup.
    BACKUP_DURABILITY_REQUIRED,
    /// Device sync needs write-ahead log durability.
    SYNC_DURABILITY_REQUIRED,
    /// Device sync is off for the index.
    SYNC_NOT_ENABLED,
    /// Change capture needs write-ahead log durability.
    CHANGES_DURABILITY_REQUIRED,
    /// A cluster without a backup store cannot turn change capture on.
    CHANGES_BACKUP_STORE_REQUIRED,
    /// A cluster node runs a specification version that keeps no history for change capture.
    CHANGES_NOT_READY,
    /// Change capture is off for the index.
    CHANGES_NOT_ENABLED,
    /// A filtered request for changes reached an index that records no previous document.
    CHANGES_PREVIOUS_DOCUMENT_REQUIRED,
    /// A cluster node is taking the backup that a document export of the changes needs.
    CHANGES_EXPORT_PREPARING,
    /// A request for changes gives a malformed epoch or a list of positions that does not cover the index.
    CHANGES_INVALID_POSITIONS,
    /// Popular query suggestions are off for the index.
    QUERY_SUGGESTIONS_NOT_ENABLED,
    /// A partition's in-memory state broke an invariant of the engine.
    PARTITION_CORRUPTED,
    /// The text analysis generation that a file names is missing from the index.
    ANALYSIS_GENERATION_MISSING,
    /// A plugin hook failed.
    HOOK_ERROR,
    /// The engine failed in a way that no other code describes.
    INTERNAL_ERROR,
    /// A query names a field that the schema lacks or that cannot serve the request.
    SEARCH_INVALID_FIELD,
    /// A vector has a dimension other than the one that its field declares.
    VECTOR_DIMENSION_MISMATCH,
    /// A filter is malformed or crosses a filter limit.
    SEARCH_INVALID_FILTER,
    /// A query asks for a search mode that the index cannot serve.
    SEARCH_INVALID_MODE,
    /// A search cursor is malformed or belongs to another query.
    SEARCH_INVALID_CURSOR,
    /// A query asks for results beyond the result window.
    SEARCH_RESULT_WINDOW_EXCEEDED,
    SEARCH_RESPONSE_TOO_LARGE,
    SEARCH_TOTAL_OVERFLOW,
    MULTI_SEARCH_NOT_READY,
    TOO_MANY_REQUESTS,
    /// A query counted more work than the work cap allows.
    SEARCH_WORK_CAP_EXCEEDED,
    /// A quoted phrase is malformed.
    SEARCH_INVALID_PHRASE,
    /// A phrase query reached an index that tracks no positions.
    SEARCH_PHRASE_NOT_READY,
    /// The engine holds no language module of the requested name.
    LANGUAGE_NOT_SUPPORTED,
    /// A file has a format version, compression, or encryption that this release cannot read.
    ENVELOPE_VERSION_MISMATCH,
    /// A file does not begin with the `NRSL` magic bytes.
    ENVELOPE_INVALID_MAGIC,
    /// An index has reached its partition limit.
    PARTITION_CAPACITY_EXCEEDED,
    /// A restore needs more memory than the process has free.
    RESTORE_MEMORY_EXCEEDED,
    /// The engine blocks writes while its memory is above the configured limit.
    MEMORY_WRITE_BLOCKED,
    /// A later analysis change replaced this one before it finished.
    ANALYSIS_CHANGE_REPLACED,
    /// An analysis change is still building.
    ANALYSIS_CHANGE_NOT_READY,
    /// The rebuild of an index's analysis needs more memory than the process has free.
    ANALYSIS_REBUILD_MEMORY_EXCEEDED,
    /// An embedding adapter failed.
    EMBEDDING_FAILED,
    /// An embedding adapter returned a vector of the wrong dimension.
    EMBEDDING_DIMENSION_MISMATCH,
    /// A document gives no text for an embedded vector field.
    EMBEDDING_NO_SOURCE,
    /// The embedding configuration is invalid or names a missing adapter.
    EMBEDDING_CONFIG_INVALID,
    /// A rerank adapter failed.
    RERANK_FAILED,
    /// The rerank configuration is invalid or names a missing adapter.
    RERANK_CONFIG_INVALID,
    /// A document leaves out a field that the index requires.
    DOC_MISSING_REQUIRED_FIELD,
    /// A configuration value is invalid.
    CONFIG_INVALID,
    /// A cluster node runs a specification version that serves no device sync.
    SYNC_NOT_READY,
    /// A cluster node that leads a partition did not answer a read in time.
    QUERY_NODE_TIMEOUT,
    /// A partition of a cluster index has no copy that can serve a read.
    QUERY_NO_ACTIVE_REPLICA,
    /// A cluster node refused a read for a partition that another node leads.
    PARTITION_NOT_PRIMARY,
    /// A cluster node gave an answer that a read cannot use.
    QUERY_ROUTING_FAILED,
    /// A cluster node does not serve the operation, so the caller runs it against a single-node engine.
    CLUSTER_OPERATION_UNSUPPORTED,
}

impl fmt::Display for ErrorCode {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(self.as_str())
    }
}

/// The error that every fallible operation of this crate returns.
///
/// The [`code`](NarsilError::code) names the rule that the operation broke, with the spelling that every
/// Narsil implementation uses, and the message says what happened in words. The
/// [`details`](NarsilError::details) carry the values behind the failure, such as the field, the index, or the
/// limit involved, under the keys that every Narsil implementation uses for the same refusal.
#[derive(Debug, Clone, PartialEq)]
pub struct NarsilError {
    code: ErrorCode,
    message: String,
    details: Option<Box<Map>>,
    spec_code: Option<Box<str>>,
}

impl NarsilError {
    /// Builds an error with `code` and a message for a person to read, and with no details.
    pub fn new(code: ErrorCode, message: impl Into<String>) -> NarsilError {
        NarsilError {
            code,
            message: message.into(),
            details: None,
            spec_code: None,
        }
    }

    /// Builds an error with the specification code `spec_code`, which a cluster node raises and which
    /// [`ErrorCode`] may lack; such an error reports `INTERNAL_ERROR` as its [`code`](NarsilError::code) and keeps
    /// `spec_code` for [`spec_code`](NarsilError::spec_code).
    #[doc(hidden)]
    pub fn with_spec_code(spec_code: &str, message: impl Into<String>) -> NarsilError {
        match ErrorCode::from_name(spec_code) {
            Some(code) => NarsilError::new(code, message),
            None => NarsilError {
                spec_code: Some(spec_code.into()),
                ..NarsilError::new(ErrorCode::INTERNAL_ERROR, message)
            },
        }
    }

    /// Returns the specification code of the error: the one that [`NarsilError::with_spec_code`] kept, or the
    /// spelling of [`code`](NarsilError::code).
    #[doc(hidden)]
    pub fn spec_code(&self) -> &str {
        self.spec_code.as_deref().unwrap_or(self.code.as_str())
    }

    /// Returns this error with `details` in place of any that it held, where an empty set of details leaves the
    /// error with none.
    pub fn with_details<K: Into<String>>(
        mut self,
        details: impl IntoIterator<Item = (K, Value)>,
    ) -> NarsilError {
        let details: Map = details.into_iter().collect();
        self.details = (!details.is_empty()).then(|| Box::new(details));
        self
    }

    /// Returns the values behind the failure, or `None` when the code and the message say everything.
    pub fn details(&self) -> Option<&Map> {
        self.details.as_deref()
    }

    /// Returns the code that names the rule that the operation broke.
    pub fn code(&self) -> ErrorCode {
        self.code
    }

    /// Returns the message for a person to read.
    pub fn message(&self) -> &str {
        &self.message
    }
}

impl fmt::Display for NarsilError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{}: {}", self.spec_code(), self.message)
    }
}

impl std::error::Error for NarsilError {}

/// The result of every fallible operation of this crate.
pub type Result<T, E = NarsilError> = std::result::Result<T, E>;

pub(crate) fn fail<T>(code: ErrorCode, message: impl Into<String>) -> Result<T> {
    Err(NarsilError::new(code, message))
}

pub(crate) fn instance_shut_down() -> NarsilError {
    NarsilError::new(
        ErrorCode::INSTANCE_SHUT_DOWN,
        "This Narsil instance has been shut down",
    )
}

pub(crate) fn index_not_found(index_name: &str) -> NarsilError {
    NarsilError::new(
        ErrorCode::INDEX_NOT_FOUND,
        format!("Index \"{index_name}\" does not exist"),
    )
    .with_details([("indexName", Value::from(index_name))])
}

pub(crate) fn fail_with<T, K: Into<String>>(
    code: ErrorCode,
    message: impl Into<String>,
    details: impl IntoIterator<Item = (K, Value)>,
) -> Result<T> {
    Err(NarsilError::new(code, message).with_details(details))
}

pub(crate) fn load_failed<T>(message: impl Into<String>) -> Result<T> {
    fail(ErrorCode::PERSISTENCE_LOAD_FAILED, message)
}

pub(crate) fn load_failed_with<T, K: Into<String>>(
    message: impl Into<String>,
    details: impl IntoIterator<Item = (K, Value)>,
) -> Result<T> {
    fail_with(ErrorCode::PERSISTENCE_LOAD_FAILED, message, details)
}
