use super::{Address, Admission, not_ready};
use crate::constants::MULTI_SEARCH_SPEC_VERSION;
use crate::data::{blocking::off_executor, stored_index};
use crate::error::{ClusterError, ClusterResult, codes};
use crate::query::{
    selection::{QueryKeyedSelector, copies_in_selection_order},
    wire_query::bm25_value,
};
use crate::reads::{ReadDeps, live_serving_name};
use crate::version::{reaches_version, shares_major_version};
use narsil::coordination::query_binding;
use narsil::partitions::ClusterPlan;
use narsil::{MultiQuery, Value};
use std::collections::HashSet;
use std::sync::Arc;

pub(super) struct Route {
    pub generation: u64,
    pub bm25: Option<Value>,
    pub copies: Vec<Vec<Address>>,
}

pub(crate) async fn check_space(
    deps: &ReadDeps,
    index: &str,
    field: &str,
    space: &str,
) -> ClusterResult<()> {
    let revision = deps.placement.revision();
    let name = live_serving_name(deps, index).await?;
    let schema = deps
        .coordinator
        .schema(&name)
        .await?
        .ok_or_else(not_ready)?;
    let stored = stored_index(&deps.coordinator, &name, &schema)
        .await?
        .ok_or_else(not_ready)?;
    let settings = deps.placement.clone();
    let (index, field, space) = (index.to_owned(), field.to_owned(), space.to_owned());
    off_executor(move || {
        let uuid = stored.index_uuid.clone();
        let placed = settings.index(&index, name, stored, revision)?;
        settings.register_space(placed, uuid, field, space)
    })
    .await?
}

pub(super) async fn prepare(
    deps: &Arc<ReadDeps>,
    request: &MultiQuery,
    admission: &mut Admission,
    retry: bool,
) -> ClusterResult<(ClusterPlan, Vec<Route>)> {
    let supported: HashSet<_> = deps
        .coordinator
        .list_nodes()
        .await?
        .into_iter()
        .filter(|n| {
            shares_major_version(&n.version)
                && reaches_version(&n.version, MULTI_SEARCH_SPEC_VERSION)
        })
        .map(|n| n.node_id)
        .collect();
    let revision = deps.placement.revision();
    let mut routes = Vec::new();
    let mut indices = Vec::new();
    for (position, item) in request.searches.iter().enumerate() {
        let name = live_serving_name(deps, &item.index).await?;
        let schema = deps.coordinator.schema(&name).await?.ok_or_else(|| {
            ClusterError::new(
                codes::INDEX_NOT_FOUND,
                format!("Index '{}' does not exist", item.index),
            )
        })?;
        let stored = stored_index(&deps.coordinator, &name, &schema)
            .await?
            .ok_or_else(not_ready)?;
        let table = deps.view.read_live(&name).await?.ok_or_else(not_ready)?;
        if stored.index_uuid.is_empty()
            || table
                .index_uuid
                .as_ref()
                .is_some_and(|id| id != &stored.index_uuid)
            || table.assignments.len() != stored.partition_count
            || stored.partition_count == 0
        {
            return Err(not_ready());
        }
        if let Some(first) = admission.identities.get(position) {
            if first != &stored.index_uuid {
                return Err(super::super::embedding::replaced_index(first));
            }
        } else {
            admission.identities.push(stored.index_uuid.clone());
        }
        let selector = QueryKeyedSelector::new(&query_binding(&item.query));
        let mut copies = Vec::with_capacity(stored.partition_count);
        for id in 0..stored.partition_count {
            let assignment = table.assignments.get(id as f64).ok_or_else(not_ready)?;
            let mut candidates = copies_in_selection_order(assignment, &selector, id as u32);
            if candidates.is_empty() {
                return Err(ClusterError::new(
                    codes::QUERY_NO_ACTIVE_REPLICA,
                    "A partition has no eligible copy",
                ));
            }
            candidates.retain(|node| supported.contains(node));
            if candidates.is_empty() {
                return Err(not_ready());
            }
            if retry && candidates.len() > 1 {
                candidates.rotate_left(1);
            }
            copies.push(
                candidates
                    .into_iter()
                    .map(|node| Address {
                        deps: deps.clone(),
                        node,
                        index: name.clone(),
                        uuid: stored.index_uuid.clone(),
                        partition: id as u32,
                    })
                    .collect(),
            );
        }
        routes.push(Route {
            generation: stored.generation,
            bm25: stored.config.bm25.as_ref().map(bm25_value),
            copies,
        });
        indices.push((item.index.clone(), name, stored));
    }
    let settings = deps.placement.clone();
    let cache = admission.embeddings.clone();
    let cancel = admission.cancel.clone();
    let permit = admission.permit.clone();
    let ids = admission.identities.clone();
    let request_has_text = request
        .searches
        .iter()
        .any(|item| item.query.vector.as_ref().is_some_and(|v| v.text.is_some()));
    let request = request.clone();
    let plan = off_executor(move || {
        let _held = permit;
        let indices = indices
            .into_iter()
            .map(|(logical, serving, stored)| settings.index(&logical, serving, stored, revision))
            .collect::<ClusterResult<Vec<_>>>()?;
        ClusterPlan::new(
            settings.engine.clone(),
            &indices,
            &cache,
            request,
            &ids,
            &cancel,
        )
        .map_err(ClusterError::from)
    })
    .await??;
    if request_has_text {
        for route in &routes {
            if let Some(address) = route.copies.first().and_then(|copies| copies.first())
                && !deps.view.holds_index(&address.index, &address.uuid)
            {
                super::super::embedding::require_current_index(deps, &address.index, &address.uuid)
                    .await?;
            }
        }
    }
    Ok((plan, routes))
}
