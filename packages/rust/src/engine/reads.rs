use std::collections::BTreeMap;

use super::index::IndexState;
use super::index_lifecycle::{ClosedListing, IndexResidencyState};
use super::query::projected::projected_document;
use super::query::projection::resolve_projection;
use super::{DocumentProjection, EngineInner, Narsil};
use crate::error::Result;
use crate::value::Map;

#[derive(Debug, Clone, PartialEq)]
pub struct IndexInfo {
    pub name: String,
    pub document_count: u64,
    pub partition_count: usize,
    pub language: String,
    pub analysis_stale: bool,
    pub state: IndexResidencyState,
    pub reopen_count: u64,
}

pub(crate) fn list_indexes(engine: &EngineInner) -> Vec<IndexInfo> {
    engine.read_held_indexes(|open, closed| {
        let mut listed = listed_indexes(open, closed);
        engine.listing.arrange(&mut listed, |info| &info.name);
        listed
    })
}

fn listed_indexes(open: &[&IndexState], closed: Vec<ClosedListing>) -> Vec<IndexInfo> {
    let mut listed: Vec<IndexInfo> = open
        .iter()
        .map(|index| IndexInfo {
            name: index.name.clone(),
            document_count: index.document_count(),
            partition_count: index.partitions().len(),
            language: index.analyser().language().name().to_string(),
            analysis_stale: index.analysis_stale(),
            state: IndexResidencyState::Open,
            reopen_count: index.residency.reopen_count(),
        })
        .collect();
    listed.extend(closed.into_iter().map(|listing| IndexInfo {
        name: listing.name,
        document_count: listing.closed.document_count,
        partition_count: listing.closed.partition_count,
        language: listing.closed.language,
        analysis_stale: false,
        state: listing.state,
        reopen_count: listing.reopen_count,
    }));
    listed
}

pub(crate) fn get(
    index: &IndexState,
    doc_id: &str,
    projection: Option<&DocumentProjection>,
) -> Result<Option<Map>> {
    let projection = resolve_projection(projection, index);
    projected_document(index, doc_id, &projection)
}

pub(crate) fn get_multiple(
    index: &IndexState,
    doc_ids: &[String],
    projection: Option<&DocumentProjection>,
) -> Result<BTreeMap<String, Map>> {
    let projection = resolve_projection(projection, index);
    let mut found = BTreeMap::new();
    for doc_id in doc_ids {
        if let Some(document) = projected_document(index, doc_id, &projection)? {
            found.insert(doc_id.clone(), document);
        }
    }
    Ok(found)
}

pub(crate) fn has(index: &IndexState, doc_id: &str) -> Result<bool> {
    let partitions = index.partitions();
    Ok(index.locate(&partitions, doc_id)?.is_some())
}

impl Narsil {
    pub fn get(&self, index: &str, doc_id: &str) -> Result<Option<Map>> {
        self.get_with(index, doc_id, None)
    }

    pub fn get_with(
        &self,
        index: &str,
        doc_id: &str,
        projection: Option<&DocumentProjection>,
    ) -> Result<Option<Map>> {
        self.inner
            .read_index(index, |state| get(state, doc_id, projection))
    }

    pub fn get_multiple(&self, index: &str, doc_ids: &[String]) -> Result<BTreeMap<String, Map>> {
        self.get_multiple_with(index, doc_ids, None)
    }

    pub fn get_multiple_with(
        &self,
        index: &str,
        doc_ids: &[String],
        projection: Option<&DocumentProjection>,
    ) -> Result<BTreeMap<String, Map>> {
        self.inner
            .read_index(index, |state| get_multiple(state, doc_ids, projection))
    }

    pub fn has(&self, index: &str, doc_id: &str) -> Result<bool> {
        self.inner.read_index(index, |state| has(state, doc_id))
    }

    pub fn count_documents(&self, index: &str) -> Result<u64> {
        self.inner
            .read_index(index, |state| Ok(state.document_count()))
    }
}
