use crate::error::{ErrorCode, NarsilError, Result};
use crate::format::metadata::open_lenient_envelope;
use crate::value::{Map, Value, decode_value, javascript_text};

use super::documents::{V2Documents, decode_v2_documents};
use super::vector_parts::{EarlierVectorPart, decode_vector_parts, vector_fields_of};

const INDEX_SNAPSHOT_ENVELOPE_VERSION: u8 = 3;
const EARLIER_SNAPSHOT_VERSION: f64 = 2.0;

pub(crate) fn open_index_snapshot(bytes: &[u8]) -> Result<Vec<u8>> {
    let (header, payload) = open_lenient_envelope(bytes, INDEX_SNAPSHOT_ENVELOPE_VERSION)?;
    if header.envelope_format_version != INDEX_SNAPSHOT_ENVELOPE_VERSION {
        return Err(NarsilError::new(
            ErrorCode::ENVELOPE_VERSION_MISMATCH,
            format!(
                "Expected an index snapshot envelope of format v{INDEX_SNAPSHOT_ENVELOPE_VERSION}, received format v{}",
                header.envelope_format_version
            ),
        ));
    }
    Ok(payload)
}
const OLDER_SNAPSHOT_VERSION: f64 = 1.0;

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct EarlierIndexSnapshot {
    pub(crate) settings: Map,
    pub(crate) schema: Map,
    pub(crate) language: String,
    pub(crate) partitions: Vec<V2Documents>,
    pub(crate) vector_indexes: Vec<(String, Vec<EarlierVectorPart>)>,
}

fn rejected(message: impl Into<String>) -> NarsilError {
    NarsilError::new(ErrorCode::DOC_VALIDATION_FAILED, message)
}

fn require_earlier_version(version: Option<&Value>) -> Result<()> {
    match version {
        Some(Value::Number(number)) if *number == EARLIER_SNAPSHOT_VERSION => Ok(()),
        Some(Value::Number(number)) if *number == OLDER_SNAPSHOT_VERSION => Err(NarsilError::new(
            ErrorCode::ENVELOPE_VERSION_MISMATCH,
            "The snapshot holds layout 1, which a release before engine 0.3.0 wrote and which this release cannot restore. Export the documents with the release that wrote it and import the export",
        )),
        other => Err(rejected(format!(
            "Unsupported snapshot version: {}. Expected version 2",
            javascript_text(other)
        ))),
    }
}

pub(crate) fn decode_index_snapshot(payload: &[u8]) -> Result<EarlierIndexSnapshot> {
    let decoded = decode_value(payload).map_err(|error| {
        rejected(format!(
            "Snapshot data is not a Narsil snapshot: {}",
            error.message()
        ))
    })?;
    let Value::Object(mut settings) = decoded else {
        return Err(rejected("Snapshot data does not hold a snapshot envelope"));
    };
    require_earlier_version(settings.get("version"))?;
    let Some(Value::Object(schema)) = settings.remove("schema") else {
        return Err(rejected("Invalid snapshot: missing or invalid schema"));
    };
    let language = match settings.remove("language") {
        Some(Value::String(language)) if !language.is_empty() => language,
        _ => return Err(rejected("Invalid snapshot: missing or invalid language")),
    };
    let Some(Value::Array(payloads)) = settings.remove("partitions") else {
        return Err(rejected("Invalid snapshot: missing partitions"));
    };
    let payloads = payloads
        .into_iter()
        .map(|payload| match payload {
            Value::Bytes(bytes) => Ok(bytes),
            _ => Err(rejected("Invalid snapshot: missing partitions")),
        })
        .collect::<Result<Vec<_>>>()?;
    let vector_indexes =
        vector_fields_of(settings.get("vectorIndexes"), decode_vector_parts, || {
            rejected("Invalid snapshot: vectorIndexes must be a map")
        })?;
    settings.remove("vectorIndexes");
    let partitions = payloads
        .iter()
        .map(|payload| decode_v2_documents(payload))
        .collect::<Result<Vec<_>>>()?;
    Ok(EarlierIndexSnapshot {
        settings,
        schema,
        language,
        partitions,
        vector_indexes,
    })
}
