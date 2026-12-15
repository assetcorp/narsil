use super::super::{bad_field, invalid};
use crate::engine::index::{IndexState, guarded};
use crate::engine::lifecycle::build_index;
use crate::{IndexConfig, Narsil, Result, Value, validate_index_name};
use std::sync::Arc;

#[derive(Clone)]
pub struct ClusterIndex(pub(in crate::engine::query::multi) Arc<IndexState>);

impl ClusterIndex {
    pub fn new(engine: &Narsil, name: &str, config: IndexConfig) -> Result<Self> {
        validate_index_name(name)?;
        let inner = &engine.inner;
        inner.guard_shutdown()?;
        Ok(Self(Arc::new(build_index(inner, name, config)?)))
    }

    pub fn register_vector_space(&self, field: &str, space: &str) -> Result<()> {
        if space.trim().is_empty() {
            return Err(invalid("A vector space requires a non-empty identifier"));
        }
        if !self.0.schema.vector_paths.contains(field) {
            return Err(bad_field());
        }
        guarded(&self.0.multi.spaces).insert(field.to_owned(), space.to_owned());
        Ok(())
    }

    pub fn schema(&self) -> Value {
        Value::Object(self.0.schema.definition.clone())
    }
}
