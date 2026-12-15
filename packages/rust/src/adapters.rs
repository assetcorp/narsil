use std::error::Error;

pub type AdapterError = Box<dyn Error + Send + Sync>;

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

    /// Embeds one text.
    fn embed(&self, input: &str, purpose: EmbeddingPurpose) -> Result<Vec<f32>, AdapterError>;

    fn embed_batch(
        &self,
        inputs: &[String],
        purpose: EmbeddingPurpose,
    ) -> Result<Vec<Vec<f32>>, AdapterError> {
        inputs
            .iter()
            .map(|input| self.embed(input, purpose))
            .collect()
    }
}

pub trait RerankAdapter: Send + Sync {
    fn score(&self, query: &str, documents: &[String]) -> Result<Vec<f64>, AdapterError>;
}
