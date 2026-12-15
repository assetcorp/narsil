use std::collections::BTreeMap;
use std::sync::Arc;

use super::EngineInner;
use super::adapter_registry::AdapterRegistry;
use super::index::{IndexState, guarded};
use super::vectors::embedding::{CheckedAdapter, EmbeddingRange, validate_embedding_fields};
use crate::adapters::{EmbeddingAdapter, RerankAdapter};
use crate::config::{AdapterSetting, IndexConfig, compiled_config_schema};
use crate::error::{ErrorCode, NarsilError, Result};
use crate::schema::CompiledSchema;
use crate::util::text::javascript_trim;
use crate::value::Value;

type Requirement = (usize, Arc<str>);

#[derive(Default)]
struct Limits {
    entries: BTreeMap<Requirement, usize>,
    bounds: Option<(Requirement, Requirement)>,
}

impl Limits {
    fn refresh(&mut self) {
        self.bounds = self
            .entries
            .first_key_value()
            .zip(self.entries.last_key_value())
            .map(|((low, _), (high, _))| (low.clone(), high.clone()));
    }

    fn validate(&self, name: &str, range: EmbeddingRange, implicit: bool) -> Result<()> {
        let Some((low, high)) = &self.bounds else {
            return Ok(());
        };
        for (length, index) in [low, high] {
            let requested = (!implicit).then_some(*length as u32);
            if range.resolve(requested).ok() != Some(*length) {
                let message = format!(
                    "Cannot bind embedding adapter \"{name}\" to index \"{index}\": the index requires {length} dimensions"
                );
                return Err(
                    NarsilError::new(ErrorCode::EMBEDDING_DIMENSION_MISMATCH, message)
                        .with_details([
                            ("indexName", Value::from(index.as_ref())),
                            ("adapter", Value::from(name)),
                        ]),
                );
            }
        }
        Ok(())
    }
}

#[derive(Default)]
pub(super) struct Requirements {
    explicit: Limits,
    implicit: Limits,
}

impl Requirements {
    fn limits(&mut self, implicit: bool) -> &mut Limits {
        if implicit {
            &mut self.implicit
        } else {
            &mut self.explicit
        }
    }
}

pub(super) struct Registration {
    registry: Arc<AdapterRegistry>,
    adapter: String,
    implicit: bool,
    field: Requirement,
}

impl Drop for Registration {
    fn drop(&mut self) {
        let mut requirements = guarded(&self.registry.requirements);
        let Some(group) = requirements.get_mut(&self.adapter) else {
            return;
        };
        let limits = group.limits(self.implicit);
        if let Some(count) = limits.entries.get_mut(&self.field) {
            *count -= 1;
            if *count == 0 {
                limits.entries.remove(&self.field);
                limits.refresh();
            }
        }
        if group.implicit.entries.is_empty() && group.explicit.entries.is_empty() {
            requirements.remove(&self.adapter);
        }
    }
}

pub(super) fn check_publication(engine: &EngineInner, index: &IndexState) -> Result<()> {
    let Some(binding) = index.vectors.embedding() else {
        return Ok(());
    };
    let Some(name) = binding.adapter_name() else {
        return Ok(());
    };
    let registration = hold_requirement(
        &engine.adapters,
        &index.name,
        name,
        &index.schema,
        &binding.fields,
        binding.dimensions,
    )?;
    *guarded(&index.registration) = Some(registration);
    Ok(())
}

pub(super) fn recover_requirement(
    engine: &EngineInner,
    index: &str,
    config: &IndexConfig,
) -> Result<Option<Registration>> {
    let Some(binding) = &config.embedding else {
        return Ok(None);
    };
    let Some(AdapterSetting::Named(name)) = &binding.adapter else {
        return Ok(None);
    };
    let schema = compiled_config_schema(config)?;
    hold_requirement(
        &engine.adapters,
        index,
        name,
        &schema,
        &binding.fields,
        binding.dimensions,
    )
    .map(Some)
}

fn hold_requirement(
    registry: &Arc<AdapterRegistry>,
    index: &str,
    name: &str,
    schema: &CompiledSchema,
    fields: &[(String, Vec<String>)],
    requested: Option<u32>,
) -> Result<Registration> {
    let dimensions = requested.map_or_else(
        || {
            fields
                .first()
                .and_then(|(path, _)| schema.field_type(path))
                .map_or(0, |field| field.dimension as usize)
        },
        |length| length as usize,
    );
    validate_embedding_fields(fields, schema, dimensions)?;
    let registered = registry.embedding();
    if let Some(adapter) = registered.get(name) {
        let length = adapter.range.resolve(requested)?;
        if length != dimensions {
            validate_embedding_fields(fields, schema, length)?;
        }
    }
    let field = (dimensions, Arc::<str>::from(index));
    let implicit = requested.is_none();
    let mut requirements = guarded(&registry.requirements);
    let limits = requirements
        .entry(name.to_string())
        .or_default()
        .limits(implicit);
    *limits.entries.entry(field.clone()).or_default() += 1;
    limits.refresh();
    drop(requirements);
    Ok(Registration {
        registry: registry.clone(),
        adapter: name.to_string(),
        implicit,
        field,
    })
}

pub(crate) fn register_embedding_adapter(
    engine: &EngineInner,
    name: &str,
    adapter: Arc<dyn EmbeddingAdapter>,
) -> Result<()> {
    engine.guard_shutdown()?;
    if javascript_trim(name).is_empty() {
        return Err(NarsilError::new(
            ErrorCode::EMBEDDING_CONFIG_INVALID,
            "Embedding adapter names must be non-empty strings",
        ));
    }
    let range = EmbeddingRange::of(adapter.as_ref())?;
    let mut registered = engine.adapters.embedding_mut();
    engine.guard_shutdown()?;
    if let Some(requirements) = guarded(&engine.adapters.requirements).get(name) {
        requirements.explicit.validate(name, range, false)?;
        requirements.implicit.validate(name, range, true)?;
    }
    let previous = registered.insert(
        name,
        CheckedAdapter {
            model: adapter,
            range,
        },
    );
    drop(registered);
    drop(previous);
    Ok(())
}

pub(crate) fn register_rerank_adapter(
    engine: &EngineInner,
    name: &str,
    adapter: Arc<dyn RerankAdapter>,
) -> Result<()> {
    engine.guard_shutdown()?;
    register_rerank_in(&engine.adapters, name, adapter)
}

pub(crate) fn register_rerank_in(
    registry: &AdapterRegistry,
    name: &str,
    adapter: Arc<dyn RerankAdapter>,
) -> Result<()> {
    if javascript_trim(name).is_empty() {
        return Err(NarsilError::new(
            ErrorCode::RERANK_CONFIG_INVALID,
            "A rerank adapter needs a non-empty string name",
        ));
    }
    registry.rerank_mut().insert(name, adapter);
    Ok(())
}
