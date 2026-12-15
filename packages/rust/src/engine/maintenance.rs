use std::sync::Arc;

use super::sync::notify::announce_sync_settings;
use super::{Narsil, VectorMaintenanceStatus, durable, registration, synonyms};
use crate::adapters::{EmbeddingAdapter, RerankAdapter};
use crate::analysis::{StopWords, Tokenizer};
use crate::config::SynonymRule;
use crate::error::Result;

impl Narsil {
    pub fn register_tokenizer(&self, name: &str, tokenizer: Arc<dyn Tokenizer>) -> Result<()> {
        self.inner.analysis.register_tokenizer(name, tokenizer)
    }

    pub fn register_stop_words(&self, name: &str, stop_words: StopWords) -> Result<()> {
        self.inner.analysis.register_stop_words(name, stop_words)
    }

    pub fn register_embedding_adapter(
        &self,
        name: &str,
        adapter: Arc<dyn EmbeddingAdapter>,
    ) -> Result<()> {
        registration::register_embedding_adapter(&self.inner, name, adapter)
    }

    pub fn register_rerank_adapter(
        &self,
        name: &str,
        adapter: Arc<dyn RerankAdapter>,
    ) -> Result<()> {
        registration::register_rerank_adapter(&self.inner, name, adapter)
    }

    pub fn max_rerank_window(&self) -> usize {
        self.inner.adapters.rerank_settings().max_window
    }

    pub fn checkpoint(&self, index: &str) -> Result<()> {
        let outcome = durable::checkpoint_now(&*self.inner.open_index(index)?);
        if let Some(durable) = &self.inner.durable {
            durable.request_pass();
        }
        outcome
    }

    pub fn update_synonyms(&self, index: &str, rules: &[SynonymRule]) -> Result<()> {
        self.inner
            .on_current_index(index, |state| synonyms::update_synonyms(state, rules))?;
        announce_sync_settings(&self.inner, index);
        Ok(())
    }

    pub fn get_synonyms(&self, index: &str) -> Result<Vec<SynonymRule>> {
        Ok(synonyms::synonym_rules(&*self.inner.open_index(index)?))
    }

    pub fn compact_vectors(&self, index: &str, field: Option<&str>) -> Result<()> {
        let outcome = self
            .inner
            .read_index(index, |state| Ok(state.vectors.compact(&state.name, field)))?;
        self.inner.events.wrote(index);
        outcome
    }

    pub fn optimize_vectors(&self, index: &str, field: Option<&str>) -> Result<()> {
        let outcome = self.inner.read_index(index, |state| {
            Ok(state.vectors.optimize(&state.name, field))
        })?;
        self.inner.events.wrote(index);
        outcome
    }

    pub fn vector_maintenance_status(&self, index: &str) -> Result<Vec<VectorMaintenanceStatus>> {
        self.inner
            .read_index(index, |state| Ok(state.vectors.maintenance_status()))
    }
}
