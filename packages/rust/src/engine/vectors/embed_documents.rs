use crate::adapters::{EmbeddingPurpose, PartialBatch};
use crate::error::{ErrorCode, NarsilError, Result};
use crate::value::{Map, Value};

use super::embedding::{
    CheckedAdapter, EmbeddingBinding, call_adapter, require_usable_embedding, shorten,
};
use super::paths::{set_value_at, value_at};

fn kind_of(value: &Value) -> &'static str {
    match value {
        Value::Bool(_) => "boolean",
        Value::Number(_) => "number",
        Value::String(_) => "string",
        _ => "object",
    }
}

fn holds_value(document: &Map, path: &str) -> bool {
    !matches!(value_at(document, path), None | Some(Value::Null))
}

fn source_text(
    document: &Map,
    sources: &[String],
    target: &str,
    document_index: Option<usize>,
) -> Result<String> {
    let mut parts: Vec<&str> = Vec::with_capacity(sources.len());
    for source in sources {
        match value_at(document, source) {
            None | Some(Value::Null) => {}
            Some(Value::String(text)) if text.is_empty() => {}
            Some(Value::String(text)) => parts.push(text),
            Some(other) => {
                return Err(NarsilError::new(
                    ErrorCode::DOC_VALIDATION_FAILED,
                    format!(
                        "Embedding source field \"{source}\" must be a string, got {}",
                        kind_of(other)
                    ),
                )
                .with_details([
                    ("field", Value::from(source.as_str())),
                    ("targetField", Value::from(target)),
                ]));
            }
        }
    }
    if parts.is_empty() {
        return Err(NarsilError::new(
            ErrorCode::EMBEDDING_NO_SOURCE,
            format!("All source fields for embedding target \"{target}\" are missing or empty"),
        )
        .with_details(
            [("field", Value::from(target))]
                .into_iter()
                .chain(document_index.map(|at| ("documentIndex", Value::from(at)))),
        ));
    }
    Ok(parts.join("\n"))
}

fn as_value(vector: &[f32]) -> Value {
    Value::Array(
        vector
            .iter()
            .map(|&element| Value::Number(f64::from(element)))
            .collect(),
    )
}

fn embedding_failed(target: &str) -> impl FnOnce(&str) -> String + '_ {
    move |message| format!("Embedding failed for field \"{target}\": {message}")
}

pub(crate) fn embed_document(
    binding: &EmbeddingBinding,
    adapter: &CheckedAdapter,
    document: &mut Map,
) -> Result<()> {
    for (target, sources) in &binding.fields {
        if holds_value(document, target) {
            continue;
        }
        let text = source_text(document, sources, target, None)?;
        let mut vector = call_adapter(|| adapter.model.embed(&text, EmbeddingPurpose::Document))
            .map_err(|failure| failure.into_error(embedding_failed(target), Some(target)))?;
        require_usable_embedding(&vector, adapter.range.full, Some(target))?;
        shorten(&mut vector, binding.dimensions)?;
        set_value_at(document, target, as_value(&vector));
    }
    Ok(())
}

fn batch_for_field(
    adapter: &CheckedAdapter,
    texts: &[String],
    target: &str,
) -> Result<PartialBatch> {
    let mut errors = Vec::new();
    let vectors = call_adapter(|| {
        adapter
            .model
            .embed_batch(texts, EmbeddingPurpose::Document)
            .or_else(|error| {
                let batch = error.downcast::<PartialBatch>()?;
                errors = batch.failures;
                Ok(batch.vectors)
            })
    })
    .map_err(|failure| failure.into_error(embedding_failed(target), Some(target)))?;
    if vectors.len() != texts.len() {
        return Err(NarsilError::new(
            ErrorCode::EMBEDDING_FAILED,
            format!(
                "Adapter returned {} vectors for {} inputs on field \"{target}\"",
                vectors.len(),
                texts.len()
            ),
        )
        .with_details([
            ("field", Value::from(target)),
            ("expected", Value::from(texts.len())),
            ("actual", Value::from(vectors.len())),
        ]));
    }
    Ok(PartialBatch {
        vectors,
        failures: errors,
    })
}

pub(crate) fn embed_documents(
    binding: &EmbeddingBinding,
    adapter: &CheckedAdapter,
    documents: &mut [Map],
    skip: &[bool],
    lasting: &mut Vec<(usize, NarsilError)>,
) -> Vec<(usize, NarsilError)> {
    let mut failed: Vec<(usize, NarsilError)> = Vec::new();
    let mut refused: Vec<bool> = (0..documents.len())
        .map(|at| skip.get(at).copied().unwrap_or(false))
        .collect();
    for (target, sources) in &binding.fields {
        let mut positions: Vec<usize> = Vec::new();
        let mut texts: Vec<String> = Vec::new();
        for (at, document) in documents.iter().enumerate() {
            if refused[at] || holds_value(document, target) {
                continue;
            }
            match source_text(document, sources, target, Some(at)) {
                Ok(text) => {
                    positions.push(at);
                    texts.push(text);
                }
                Err(error) => {
                    refused[at] = true;
                    failed.push((at, error));
                }
            }
        }
        if texts.is_empty() {
            continue;
        }
        let PartialBatch { vectors, failures } = match batch_for_field(adapter, &texts, target) {
            Ok(batch) => batch,
            Err(error) => {
                for at in positions {
                    refused[at] = true;
                    lasting.push((at, error.clone()));
                }
                continue;
            }
        };
        let mut errors = failures.into_iter().peekable();
        for (row, (at, mut vector)) in positions.into_iter().zip(vectors).enumerate() {
            let checked = match errors.next_if(|(position, _)| *position == row) {
                Some((_, error)) => Err(super::embedding::AdapterFailure::of(error)
                    .into_error(embedding_failed(target), Some(target))),
                None => require_usable_embedding(&vector, adapter.range.full, Some(target))
                    .and_then(|()| shorten(&mut vector, binding.dimensions)),
            };
            match checked {
                Ok(()) => set_value_at(&mut documents[at], target, as_value(&vector)),
                Err(error) => {
                    refused[at] = true;
                    failed.push((at, error));
                }
            }
        }
    }
    failed
}
