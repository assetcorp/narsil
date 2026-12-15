use std::error::Error;
use std::fmt;

use crate::error::ErrorCode;
use crate::util::unwind::guarded;

pub type AdapterError = Box<dyn Error + Send + Sync>;

#[derive(Debug)]
pub(crate) struct PartialBatch {
    pub(crate) vectors: Vec<Vec<f32>>,
    pub(crate) failures: Vec<(usize, AdapterError)>,
}

impl fmt::Display for PartialBatch {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{} embeddings failed", self.failures.len())
    }
}

impl Error for PartialBatch {}

pub fn collect_embeddings(
    results: impl Iterator<Item = Result<Vec<f32>, AdapterError>>,
) -> Result<Vec<Vec<f32>>, AdapterError> {
    let mut failures = Vec::new();
    let vectors = results
        .enumerate()
        .map(|(at, result)| {
            result.unwrap_or_else(|error| {
                failures.push((at, error));
                Vec::new()
            })
        })
        .collect();
    if failures.is_empty() {
        Ok(vectors)
    } else {
        Err(Box::new(PartialBatch { vectors, failures }))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum EmbeddingPurpose {
    Document,
    Query,
}

pub trait EmbeddingAdapter: Send + Sync {
    fn dimensions(&self) -> usize;

    fn min_dimensions(&self) -> usize {
        self.dimensions()
    }

    fn embed(&self, input: &str, purpose: EmbeddingPurpose) -> Result<Vec<f32>, AdapterError>;

    fn embed_batch(
        &self,
        inputs: &[String],
        purpose: EmbeddingPurpose,
    ) -> Result<Vec<Vec<f32>>, AdapterError> {
        collect_embeddings(inputs.iter().map(|input| {
            guarded(ErrorCode::EMBEDDING_FAILED, "The embedding adapter", || {
                self.embed(input, purpose)
            })?
        }))
    }
}

pub trait RerankAdapter: Send + Sync {
    fn score(&self, query: &str, documents: &[String]) -> Result<Vec<f64>, AdapterError>;
}
