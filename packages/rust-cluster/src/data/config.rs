use std::collections::BTreeMap;
use std::fmt;
use std::sync::Arc;

use narsil::{EmbeddingAdapter, NarsilConfig, RerankAdapter, StopWords, Tokenizer};

use crate::constants::DEFAULT_LOG_RETENTION_BYTES;

#[derive(Clone)]
pub struct DataNodeConfig {
    pub engine: NarsilConfig,
    pub tokenizers: BTreeMap<String, Arc<dyn Tokenizer>>,
    pub stop_words: BTreeMap<String, StopWords>,
    pub embedding_adapters: BTreeMap<String, Arc<dyn EmbeddingAdapter>>,
    pub rerank_adapters: BTreeMap<String, Arc<dyn RerankAdapter>>,
    pub log_retention_bytes: u64,
}

impl DataNodeConfig {
    pub fn new(engine: NarsilConfig) -> DataNodeConfig {
        DataNodeConfig {
            engine,
            tokenizers: BTreeMap::new(),
            stop_words: BTreeMap::new(),
            embedding_adapters: BTreeMap::new(),
            rerank_adapters: BTreeMap::new(),
            log_retention_bytes: DEFAULT_LOG_RETENTION_BYTES,
        }
    }
}

impl fmt::Debug for DataNodeConfig {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("DataNodeConfig")
            .field("engine", &self.engine)
            .field("tokenizers", &self.tokenizers.keys().collect::<Vec<_>>())
            .field("stop_words", &self.stop_words.keys().collect::<Vec<_>>())
            .field(
                "embedding_adapters",
                &self.embedding_adapters.keys().collect::<Vec<_>>(),
            )
            .field(
                "rerank_adapters",
                &self.rerank_adapters.keys().collect::<Vec<_>>(),
            )
            .field("log_retention_bytes", &self.log_retention_bytes)
            .finish()
    }
}
