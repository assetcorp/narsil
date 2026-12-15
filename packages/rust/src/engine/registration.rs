use std::collections::BTreeMap;
use std::sync::Arc;

use super::EngineInner;
use super::adapter_registry::AdapterRegistry;
use super::index::{IndexState, guarded};
use super::vectors::embedding::{CheckedAdapter, EmbeddingRange, validate_embedding_fields};
use crate::adapters::{EmbeddingAdapter, RerankAdapter};
use crate::error::{ErrorCode, NarsilError, Result};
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
    let registry = &engine.adapters;
    let registered = registry.embedding();
    let dimensions = binding
        .fields
        .first()
        .and_then(|(path, _)| index.schema.field_type(path))
        .map_or(0, |field| field.dimension as usize);
    validate_embedding_fields(&binding.fields, &index.schema, dimensions)?;
    if let Some(adapter) = registered.get(name) {
        let length = adapter.range.resolve(binding.dimensions)?;
        if length != dimensions {
            validate_embedding_fields(&binding.fields, &index.schema, length)?;
        }
    }
    let field = (dimensions, Arc::<str>::from(index.name.as_str()));
    let implicit = binding.dimensions.is_none();
    let mut requirements = guarded(&registry.requirements);
    let limits = requirements
        .entry(name.to_string())
        .or_default()
        .limits(implicit);
    *limits.entries.entry(field.clone()).or_default() += 1;
    limits.refresh();
    drop(requirements);
    *guarded(&index.registration) = Some(Registration {
        registry: registry.clone(),
        adapter: name.to_string(),
        implicit,
        field,
    });
    Ok(())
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
    registered.insert(
        name,
        CheckedAdapter {
            model: adapter,
            range,
        },
    );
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
