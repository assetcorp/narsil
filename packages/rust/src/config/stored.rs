use super::payload::restored_config_fields;
use super::restore_vector::restored_embedding;
use super::types::IndexConfig;
use crate::error::{ErrorCode, NarsilError, Result};
use crate::value::{Map, Value};

fn without_nil(settings: &Map) -> Map {
    settings
        .iter()
        .filter(|(_, value)| !matches!(value, Value::Null))
        .map(|(key, value)| {
            let kept = match value {
                Value::Object(nested) => Value::Object(without_nil(nested)),
                other => other.clone(),
            };
            (key.clone(), kept)
        })
        .collect()
}

pub fn index_config_from_stored_settings(schema: Value, settings: &Map) -> Result<IndexConfig> {
    let reject = |message: &str| NarsilError::new(ErrorCode::CONFIG_INVALID, message);
    let settings = &without_nil(settings);
    let mut config = restored_config_fields(settings, &reject)?;
    config.embedding = match settings.get("embedding") {
        None | Some(Value::Null) => None,
        Some(raw) => Some(restored_embedding(raw, &reject)?),
    };
    config.language = match settings.get("language") {
        None | Some(Value::Null) => None,
        Some(Value::String(name)) => Some(name.clone()),
        Some(_) => return Err(reject("language must be a name")),
    };
    config.schema = schema;
    Ok(config)
}
