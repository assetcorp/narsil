use std::sync::Arc;

use super::EngineInner;
use super::adapter_registry::AdapterRegistry;
use super::index::{IndexState, guarded};
use super::vectors::embedding::{EmbeddingRange, validate_embedding_fields};
use crate::adapters::{EmbeddingAdapter, RerankAdapter};
use crate::error::{ErrorCode, NarsilError, Result};
use crate::util::text::javascript_trim;
use crate::value::Value;

pub(super) struct Publishing<'a> {
    registry: &'a AdapterRegistry,
    name: String,
}

impl Drop for Publishing<'_> {
    fn drop(&mut self) {
        guarded(&self.registry.publishing).remove(&self.name);
    }
}

pub(super) fn check_publication<'a>(
    engine: &'a EngineInner,
    index: &Arc<IndexState>,
) -> Result<Option<Publishing<'a>>> {
    let Some(binding) = index.vectors.embedding() else {
        return Ok(None);
    };
    let Some(name) = binding.adapter_name() else {
        return Ok(None);
    };
    let registry = &engine.adapters;
    let registered = registry.embedding();
    if let Some((_, range)) = registered.get(name) {
        validate_embedding_fields(
            &binding.fields,
            &index.schema,
            range.resolve(binding.dimensions)?,
        )?;
    }
    guarded(&registry.publishing).insert(index.name.clone(), index.clone());
    Ok(Some(Publishing {
        registry,
        name: index.name.clone(),
    }))
}

/// Registers an embedding adapter under `name`, after checking it against every index that names it, so that a
/// replacement either rebinds every such index or leaves the old adapter in place.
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
    for (index_name, index) in guarded(&engine.adapters.publishing)
        .iter()
        .chain(engine.indexes().iter())
    {
        let Some(binding) = index.vectors.embedding() else {
            continue;
        };
        if binding.adapter_name() != Some(name) {
            continue;
        }
        if let Err(error) = range
            .resolve(binding.dimensions)
            .and_then(|length| validate_embedding_fields(&binding.fields, &index.schema, length))
        {
            return Err(NarsilError::new(
                error.code(),
                format!(
                    "Cannot bind embedding adapter \"{name}\" to index \"{index_name}\": {}",
                    error.message()
                ),
            )
            .with_details([
                ("indexName", Value::from(index_name.as_str())),
                ("adapter", Value::from(name)),
            ]));
        }
    }
    registered.insert(name, (adapter, range));
    Ok(())
}

/// Registers a rerank adapter under `name`, which a query's rerank step then gives.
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
