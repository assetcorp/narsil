use std::sync::Arc;

use crate::adapters::EmbeddingAdapter;
use crate::analysis::{StopWords, Tokenizer};
use crate::value::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ScoringMode {
    Local,
    Dfs,
    Broadcast,
}

impl ScoringMode {
    pub fn name(self) -> &'static str {
        match self {
            ScoringMode::Local => "local",
            ScoringMode::Dfs => "dfs",
            ScoringMode::Broadcast => "broadcast",
        }
    }

    pub(crate) fn parse(name: &str) -> Option<ScoringMode> {
        Some(match name {
            "local" => ScoringMode::Local,
            "dfs" => ScoringMode::Dfs,
            "broadcast" => ScoringMode::Broadcast,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Bm25FieldParams {
    pub k1: Option<f64>,
    pub b: Option<f64>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Bm25Params {
    pub k1: Option<f64>,
    pub b: Option<f64>,
    pub fields: Option<Vec<(String, Bm25FieldParams)>>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct PartitionConfig {
    pub max_docs_per_partition: Option<u64>,
    pub max_partitions: Option<u64>,
    pub watermark: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Storage {
    Memory,
    Disk,
}

impl Storage {
    pub fn name(self) -> &'static str {
        match self {
            Storage::Memory => "memory",
            Storage::Disk => "disk",
        }
    }

    pub(crate) fn parse(name: &str) -> Option<Storage> {
        Some(match name {
            "memory" => Storage::Memory,
            "disk" => Storage::Disk,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Quantization {
    Osq8,
    Osq4,
    Osq2,
    Osq1,
    None,
}

impl Quantization {
    pub fn name(self) -> &'static str {
        match self {
            Quantization::Osq8 => "osq8",
            Quantization::Osq4 => "osq4",
            Quantization::Osq2 => "osq2",
            Quantization::Osq1 => "osq1",
            Quantization::None => "none",
        }
    }

    pub(crate) fn parse(name: &str) -> Option<Quantization> {
        Some(match name {
            "osq8" => Quantization::Osq8,
            "osq4" => Quantization::Osq4,
            "osq2" => Quantization::Osq2,
            "osq1" => Quantization::Osq1,
            "none" => Quantization::None,
            _ => return None,
        })
    }

    pub(crate) fn bits(self) -> u8 {
        match self {
            Quantization::Osq8 => 8,
            Quantization::Osq4 => 4,
            Quantization::Osq2 => 2,
            Quantization::Osq1 => 1,
            Quantization::None => 0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Metric {
    Cosine,
    DotProduct,
    Euclidean,
}

impl Metric {
    pub fn name(self) -> &'static str {
        match self {
            Metric::Cosine => "cosine",
            Metric::DotProduct => "dotProduct",
            Metric::Euclidean => "euclidean",
        }
    }

    pub(crate) fn parse(name: &str) -> Option<Metric> {
        Some(match name {
            "cosine" => Metric::Cosine,
            "dotProduct" => Metric::DotProduct,
            "euclidean" => Metric::Euclidean,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct HnswSettings {
    pub m: Option<u32>,
    pub ef_construction: Option<u32>,
    pub metric: Option<Metric>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct VectorPromotion {
    pub threshold: Option<u64>,
    pub filter_threshold: Option<f64>,
    pub hnsw: Option<HnswSettings>,
    pub quantization: Option<Quantization>,
    pub storage: Option<Storage>,
}

#[derive(Clone)]
pub enum AdapterSetting {
    Instance(Arc<dyn EmbeddingAdapter>),
    Named(String),
}

#[derive(Clone)]
pub struct EmbeddingConfig {
    pub dimensions: Option<u32>,
    /// Each vector field with the `string` fields whose text the engine embeds into it, in order.
    pub fields: Vec<(String, Vec<String>)>,
    pub adapter: Option<AdapterSetting>,
}

#[derive(Clone, Debug)]
pub enum StopWordsSetting {
    Named(String),
    Words(StopWords),
}

#[derive(Clone)]
pub enum TokenizerSetting {
    Instance(Arc<dyn Tokenizer>),
    Named(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SynonymRule {
    TwoWay(Vec<String>),
    OneWay { word: String, synonyms: Vec<String> },
}

#[derive(Clone, Default)]
pub struct IndexConfig {
    pub schema: Value,
    pub language: Option<String>,
    pub partitions: Option<PartitionConfig>,
    pub default_scoring: Option<ScoringMode>,
    pub bm25: Option<Bm25Params>,
    pub stop_words: Option<StopWordsSetting>,
    pub tokenizer: Option<TokenizerSetting>,
    pub track_positions: Option<bool>,
    pub text_storage: Option<Storage>,
    pub vector_promotion: Option<VectorPromotion>,
    pub strict: Option<bool>,
    pub return_vectors: Option<bool>,
    pub embedding: Option<EmbeddingConfig>,
    pub required: Option<Vec<String>>,
    pub surface_forms: Option<bool>,
    pub pattern_value_limit: Option<u64>,
    pub synonyms: Option<Vec<SynonymRule>>,
    pub fold_marks: Option<bool>,
}

impl std::fmt::Debug for IndexConfig {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("IndexConfig")
            .field("schema", &self.schema)
            .field("language", &self.language)
            .field("partitions", &self.partitions)
            .field("default_scoring", &self.default_scoring)
            .field("bm25", &self.bm25)
            .field("track_positions", &self.track_positions)
            .field("strict", &self.strict)
            .field("return_vectors", &self.return_vectors)
            .finish_non_exhaustive()
    }
}

impl IndexConfig {
    pub fn new(schema: Value) -> IndexConfig {
        IndexConfig {
            schema,
            ..IndexConfig::default()
        }
    }
}
