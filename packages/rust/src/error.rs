use std::fmt;

use crate::value::{Map, Value};

macro_rules! error_codes {
    ($($(#[$doc:meta])* $name:ident),* $(,)?) => {
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
        #[non_exhaustive]
        #[allow(non_camel_case_types)]
        pub enum ErrorCode {
            $($(#[$doc])* $name,)*
        }

        impl ErrorCode {
            pub fn as_str(self) -> &'static str {
                match self {
                    $(ErrorCode::$name => stringify!($name),)*
                }
            }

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
    SCHEMA_INVALID_TYPE,
    SCHEMA_DEPTH_EXCEEDED,
    SCHEMA_INVALID_VECTOR_DIMENSION,
    SCHEMA_INVALID_GEOPOINT,
    DOC_NOT_FOUND,
    DOC_ALREADY_EXISTS,
    DOC_VALIDATION_FAILED,
    INDEX_NOT_FOUND,
    INDEX_ALREADY_EXISTS,
    INDEX_REOPEN_CAPACITY_EXHAUSTED,
    INSTANCE_SHUT_DOWN,
    PARTITION_REBALANCING_BACKPRESSURE,
    WORKER_CRASHED,
    WORKER_BUSY,
    WORKER_TIMEOUT,
    WORKER_ACTION_FAILED,
    PERSISTENCE_SAVE_FAILED,
    PERSISTENCE_LOAD_FAILED,
    PERSISTENCE_DELETE_FAILED,
    PERSISTENCE_CRC_MISMATCH,
    PERSISTENCE_WAL_CORRUPT,
    PERSISTENCE_FSYNC_FAILED,
    BACKUP_DAMAGED,
    BACKUP_DURABILITY_REQUIRED,
    SYNC_DURABILITY_REQUIRED,
    SYNC_NOT_ENABLED,
    CHANGES_DURABILITY_REQUIRED,
    CHANGES_BACKUP_STORE_REQUIRED,
    CHANGES_NOT_READY,
    CHANGES_NOT_ENABLED,
    CHANGES_PREVIOUS_DOCUMENT_REQUIRED,
    CHANGES_EXPORT_PREPARING,
    CHANGES_INVALID_POSITIONS,
    QUERY_SUGGESTIONS_NOT_ENABLED,
    PARTITION_CORRUPTED,
    ANALYSIS_GENERATION_MISSING,
    HOOK_ERROR,
    INTERNAL_ERROR,
    SEARCH_INVALID_FIELD,
    VECTOR_DIMENSION_MISMATCH,
    SEARCH_INVALID_FILTER,
    SEARCH_INVALID_MODE,
    SEARCH_INVALID_CURSOR,
    SEARCH_RESULT_WINDOW_EXCEEDED,
    SEARCH_RESPONSE_TOO_LARGE,
    SEARCH_TOTAL_OVERFLOW,
    MULTI_SEARCH_NOT_READY,
    TOO_MANY_REQUESTS,
    SEARCH_WORK_CAP_EXCEEDED,
    SEARCH_INVALID_PHRASE,
    SEARCH_PHRASE_NOT_READY,
    LANGUAGE_NOT_SUPPORTED,
    ENVELOPE_VERSION_MISMATCH,
    ENVELOPE_INVALID_MAGIC,
    PARTITION_CAPACITY_EXCEEDED,
    RESTORE_MEMORY_EXCEEDED,
    MEMORY_WRITE_BLOCKED,
    ANALYSIS_CHANGE_REPLACED,
    ANALYSIS_CHANGE_NOT_READY,
    ANALYSIS_REBUILD_MEMORY_EXCEEDED,
    EMBEDDING_FAILED,
    EMBEDDING_DIMENSION_MISMATCH,
    EMBEDDING_NO_SOURCE,
    EMBEDDING_CONFIG_INVALID,
    RERANK_FAILED,
    RERANK_CONFIG_INVALID,
    DOC_MISSING_REQUIRED_FIELD,
    CONFIG_INVALID,
    SYNC_NOT_READY,
    QUERY_NODE_TIMEOUT,
    QUERY_NO_ACTIVE_REPLICA,
    PARTITION_NOT_PRIMARY,
    QUERY_ROUTING_FAILED,
    CLUSTER_OPERATION_UNSUPPORTED,
}

impl fmt::Display for ErrorCode {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(self.as_str())
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct NarsilError {
    code: ErrorCode,
    message: String,
    details: Option<Box<Map>>,
    spec_code: Option<Box<str>>,
}

impl NarsilError {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> NarsilError {
        NarsilError {
            code,
            message: message.into(),
            details: None,
            spec_code: None,
        }
    }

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

    #[doc(hidden)]
    pub fn spec_code(&self) -> &str {
        self.spec_code.as_deref().unwrap_or(self.code.as_str())
    }

    pub fn with_details<K: Into<String>>(
        mut self,
        details: impl IntoIterator<Item = (K, Value)>,
    ) -> NarsilError {
        let details: Map = details.into_iter().collect();
        self.details = (!details.is_empty()).then(|| Box::new(details));
        self
    }

    pub fn details(&self) -> Option<&Map> {
        self.details.as_deref()
    }

    pub fn code(&self) -> ErrorCode {
        self.code
    }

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
