use super::{BatchResult, Narsil};
use crate::error::Result;
use crate::value::Map;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct WriteOptions {
    pub wait: Option<bool>,
}

impl Narsil {
    pub fn wait_for_writes(&self, index: &str) -> Result<()> {
        self.inner.open_index(index).map(|_| ())
    }

    pub fn insert_with(
        &self,
        index: &str,
        document: Map,
        doc_id: Option<&str>,
        options: WriteOptions,
    ) -> Result<String> {
        let _ = options;
        self.insert(index, document, doc_id)
    }

    pub fn insert_batch_with(
        &self,
        index: &str,
        documents: Vec<Map>,
        options: WriteOptions,
    ) -> Result<BatchResult> {
        let _ = options;
        self.insert_batch(index, documents)
    }

    pub fn update_with(
        &self,
        index: &str,
        doc_id: &str,
        document: Map,
        options: WriteOptions,
    ) -> Result<()> {
        let _ = options;
        self.update(index, doc_id, document)
    }

    pub fn update_batch_with(
        &self,
        index: &str,
        updates: Vec<(String, Map)>,
        options: WriteOptions,
    ) -> Result<BatchResult> {
        let _ = options;
        self.update_batch(index, updates)
    }

    pub fn remove_with(&self, index: &str, doc_id: &str, options: WriteOptions) -> Result<()> {
        let _ = options;
        self.remove(index, doc_id)
    }

    pub fn remove_batch_with(
        &self,
        index: &str,
        doc_ids: Vec<String>,
        options: WriteOptions,
    ) -> Result<BatchResult> {
        let _ = options;
        self.remove_batch(index, doc_ids)
    }
}
