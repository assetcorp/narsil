mod groups;
mod partition;
pub use groups::PartitionGroup;
mod plan;
use super::super::projected::hit_document;
use super::super::projection::Projection;
use super::super::ranked::owned_key;
use super::super::sort_keys::SortPlan;
use super::Context;
use crate::ordering::OwnedSortValue;
use crate::{Map, Result, Value};
pub use partition::*;
pub use plan::*;
use std::collections::HashMap;
use std::sync::Arc;

#[derive(Default)]
pub struct RemoteDocuments {
    pub documents: HashMap<String, Arc<Map>>,
    pub sort_values: HashMap<String, Vec<Value>>,
    pub components: HashMap<String, crate::ScoreComponents>,
    pub keyword: std::collections::HashSet<String>,
    pub partial: std::collections::HashSet<String>,
}

impl Context<'_> {
    pub(super) fn document(
        &self,
        target: usize,
        id: &str,
        projection: &Projection,
    ) -> Result<Option<Arc<Map>>> {
        let run = &self.runs[target];
        let Some(remote) = self.remote else {
            return run.document(id, None, projection);
        };
        remote[target]
            .documents
            .get(id)
            .map(|stored| {
                hit_document(
                    run.index,
                    projection,
                    id,
                    &run.snapshots.pin,
                    Arc::clone(stored),
                )
            })
            .transpose()
    }

    pub(super) fn sort_values(
        &self,
        target: usize,
        id: &str,
        plan: &SortPlan<'_>,
    ) -> Result<Vec<OwnedSortValue>> {
        let run = &self.runs[target];
        let Some(remote) = self.remote else {
            return owned_key(run, plan, run.locate(id)?);
        };
        let values = remote[target]
            .sort_values
            .get(id)
            .ok_or_else(super::moved)?;
        Ok(values.iter().map(OwnedSortValue::of_cursor).collect())
    }
}
