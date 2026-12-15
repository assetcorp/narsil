use crate::engine::index::guarded;
use std::borrow::Cow;
use std::sync::{Arc, Mutex};

use super::params::{QueryParams, VectorQuery};
use crate::adapters::{EmbeddingAdapter, EmbeddingPurpose};
use crate::engine::constants::MAX_CALLS_ACROSS_INDEX_CHANGES;
use crate::engine::index::IndexState;
use crate::engine::index_lifecycle::PreparedRead;
use crate::engine::vectors::embedding::{call_adapter, require_usable_embedding, shorten};
use crate::error::{ErrorCode, NarsilError, Result};
use crate::value::Value;

fn query_adapter_missing(name: Option<&str>) -> NarsilError {
    let message = match name {
        Some(name) => format!(
            "Vector query with 'text' needs embedding adapter \"{name}\", which is not registered on this engine. Register it with registerEmbeddingAdapter or supply a raw vector."
        ),
        None => {
            "Vector query with 'text' requires an embedding adapter on the index or instance".into()
        }
    };
    NarsilError::new(ErrorCode::EMBEDDING_CONFIG_INVALID, message)
        .with_details(name.map(|name| ("adapter", Value::from(name))))
}

pub(crate) struct EmbeddedQuery<'a> {
    adapter: Option<Arc<dyn EmbeddingAdapter>>,
    dimensions: Option<u32>,
    embeddings: u32,
    superseded: bool,
    pub(crate) params: Cow<'a, QueryParams>,
}

impl EmbeddedQuery<'_> {
    fn fits(&self, index: &IndexState) -> bool {
        let Some(used) = &self.adapter else {
            return true;
        };
        self.dimensions == index.vectors.embedding().and_then(|b| b.dimensions)
            && index
                .vectors
                .embedding_adapter()
                .is_some_and(|current| Arc::ptr_eq(used, &current))
    }
}

impl PreparedRead for EmbeddedQuery<'_> {
    fn holds_for(&self, index: &IndexState) -> bool {
        self.fits(index)
    }

    fn supersede(&mut self) {
        self.superseded = true;
    }
}

/// Turns a vector clause's `text` into its `value` through the index's embedding adapter, and returns the query
/// unchanged where it gives no text. Where `earlier` holds a query that the same adapter embedded and that a read
/// never found superseded, it comes back as it stands, and where the adapter has changed before each of
/// [`MAX_CALLS_ACROSS_INDEX_CHANGES`] embeddings, the query fails with `WORKER_BUSY`.
pub(crate) fn resolve_vector_text<'a>(
    index: &IndexState,
    params: &'a QueryParams,
    earlier: Option<EmbeddedQuery<'a>>,
) -> Result<EmbeddedQuery<'a>> {
    resolve_cached(index, params, earlier, None)
}

struct Saved {
    adapter: Arc<dyn EmbeddingAdapter>,
    text: String,
    vector: Vec<f32>,
}

#[derive(Default)]
pub struct QueryEmbeddings(Mutex<Vec<Saved>>);

fn full_query_vector(
    adapter: &Arc<dyn EmbeddingAdapter>,
    text: &str,
    cache: Option<&QueryEmbeddings>,
) -> Result<Vec<f32>> {
    if let Some(cache) = cache
        && let Some(saved) = guarded(&cache.0)
            .iter()
            .find(|saved| Arc::ptr_eq(&saved.adapter, adapter) && saved.text == text)
    {
        return Ok(saved.vector.clone());
    }
    let vector =
        call_adapter(|| adapter.embed(text, EmbeddingPurpose::Query)).map_err(|failure| {
            failure.into_error(
                |message| format!("The embedding adapter cannot embed the query: {message}"),
                None,
            )
        })?;
    require_usable_embedding(&vector, adapter.dimensions(), None)?;
    if let Some(cache) = cache {
        guarded(&cache.0).push(Saved {
            adapter: adapter.clone(),
            text: text.to_owned(),
            vector: vector.clone(),
        });
    }
    Ok(vector)
}

pub(super) fn resolve_cached<'a>(
    index: &IndexState,
    params: &'a QueryParams,
    earlier: Option<EmbeddedQuery<'a>>,
    cache: Option<&QueryEmbeddings>,
) -> Result<EmbeddedQuery<'a>> {
    let embeddings = match earlier {
        Some(earlier) if !earlier.superseded && earlier.fits(index) => return Ok(earlier),
        Some(earlier) => earlier.embeddings,
        None => 0,
    };
    if embeddings >= MAX_CALLS_ACROSS_INDEX_CHANGES {
        return Err(NarsilError::new(
            ErrorCode::WORKER_BUSY,
            format!(
                "The embedding adapter of index \"{}\" changed after each of {embeddings} query embeddings",
                index.name
            ),
        )
        .with_details([
            ("indexName", Value::from(index.name.as_str())),
            ("embeddings", Value::from(embeddings)),
        ]));
    }
    let unchanged = EmbeddedQuery {
        adapter: None,
        dimensions: None,
        embeddings,
        superseded: false,
        params: Cow::Borrowed(params),
    };
    let Some(clause) = &params.vector else {
        return Ok(unchanged);
    };
    if clause.text.is_none() {
        return Ok(unchanged);
    }
    let binding = index.vectors.embedding();
    let dimensions = binding.and_then(|b| b.dimensions);
    let adapter = index.vectors.embedding_adapter();
    let vector = embed_clause(
        clause,
        adapter.as_ref(),
        binding.and_then(|b| b.adapter_name()),
        dimensions,
        cache,
    )?;
    let mut resolved = params.clone();
    resolved.vector = Some(VectorQuery {
        value: Some(vector),
        text: None,
        ..clause.clone()
    });
    Ok(EmbeddedQuery {
        adapter,
        dimensions,
        embeddings: embeddings + 1,
        superseded: false,
        params: Cow::Owned(resolved),
    })
}

fn embed_clause(
    clause: &VectorQuery,
    adapter: Option<&Arc<dyn EmbeddingAdapter>>,
    name: Option<&str>,
    dimensions: Option<u32>,
    cache: Option<&QueryEmbeddings>,
) -> Result<Vec<f32>> {
    if clause.value.is_some() {
        return Err(NarsilError::new(
            ErrorCode::EMBEDDING_CONFIG_INVALID,
            "Vector query cannot have both 'text' and 'value'",
        ));
    }
    let adapter = adapter.ok_or_else(|| query_adapter_missing(name))?;
    let text = clause.text.as_deref().unwrap_or_default();
    if text.is_empty() {
        return Err(NarsilError::new(
            ErrorCode::DOC_VALIDATION_FAILED,
            "Vector query 'text' must not be empty",
        ));
    }
    let mut vector = full_query_vector(adapter, text, cache)?;
    shorten(&mut vector, dimensions)?;
    Ok(vector)
}

pub struct ClusterEmbedding {
    adapter: Option<Arc<dyn EmbeddingAdapter>>,
    dimensions: Option<u32>,
}

impl ClusterEmbedding {
    pub fn new(engine: &crate::Narsil, schema: &Value, raw: Option<&Value>) -> Result<Self> {
        use crate::config::restored_embedding;
        use crate::engine::vectors::embedding::bind_embedding;
        use crate::schema::{CompiledSchema, validate_schema};

        let config = raw
            .map(|raw| {
                restored_embedding(raw, &|message| {
                    NarsilError::new(ErrorCode::EMBEDDING_CONFIG_INVALID, message)
                })
            })
            .transpose()?;
        let registry = &engine.inner.adapters;
        let schema = CompiledSchema::of(validate_schema(schema)?)?;
        let binding = bind_embedding(config.as_ref(), &schema, &registry.embedding(), false)?;
        Ok(Self {
            adapter: binding
                .as_ref()
                .and_then(|binding| binding.adapter(registry)),
            dimensions: binding.and_then(|binding| binding.dimensions),
        })
    }

    pub fn embed(&self, clause: &VectorQuery, cache: &QueryEmbeddings) -> Result<Vec<f32>> {
        embed_clause(
            clause,
            self.adapter.as_ref(),
            None,
            self.dimensions,
            Some(cache),
        )
    }
}
