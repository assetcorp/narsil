use crate::config::{
    IndexConfig, require_surface_forms_for_partial_fields, validate_bm25_params,
    validate_partition_config, validate_pattern_value_limit, validate_vector_promotion,
};
use crate::error::{ErrorCode, Result};
use crate::schema::{CompiledSchema, require_creatable_schema, schema_fields, validate_schema};
use crate::synonyms::rules::validate_synonym_rules;

const SYNONYMS_SOURCE: &str = "synonyms";

pub fn require_restorable_config(config: &IndexConfig) -> Result<()> {
    let definition = validate_schema(&config.schema)?;
    require_creatable_schema(&schema_fields(&definition)?)?;
    let schema = CompiledSchema::of(definition)?;
    validate_pattern_value_limit(config.pattern_value_limit)?;
    require_surface_forms_for_partial_fields(&schema, config.surface_forms)?;
    if let Some(promotion) = &config.vector_promotion {
        validate_vector_promotion(promotion)?;
    }
    if let Some(bm25) = &config.bm25 {
        validate_bm25_params(bm25, &schema, ErrorCode::CONFIG_INVALID, true)?;
    }
    if let Some(partitions) = &config.partitions {
        validate_partition_config(partitions)?;
    }
    if let Some(rules) = &config.synonyms {
        validate_synonym_rules(rules, SYNONYMS_SOURCE)?;
    }
    Ok(())
}
