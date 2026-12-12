use super::{Address, Admission, SearchSettings, not_ready};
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
use narsil::{IndexConfig, MultiQuery, Narsil, Value};
use std::collections::HashSet;
use std::sync::Arc;

pub(super) struct Route {
    pub generation: u64,
    pub bm25: Option<Value>,
    pub copies: Vec<Vec<Address>>,
}

struct Metadata {
    name: String,
    uuid: String,
    config: IndexConfig,
}

fn engine(settings: SearchSettings, indices: Vec<Metadata>) -> ClusterResult<Narsil> {
    let data = settings.data;
    let engine = Narsil::open_with(data.engine, move |engine| {
        for (name, tokenizer) in data.tokenizers {
            engine.register_tokenizer(&name, tokenizer)?;
        }
        for (name, words) in data.stop_words {
            engine.register_stop_words(&name, words)?;
        }
        for (name, adapter) in data.embedding_adapters {
            engine.register_embedding_adapter(&name, adapter)?;
        }
        for (name, adapter) in data.rerank_adapters {
            engine.register_rerank_adapter(&name, adapter)?;
        }
        Ok(())
    })?;
    for index in indices {
        engine.create_index(&index.name, index.config)?;
        for ((uuid, field), space) in &settings.spaces {
            if *uuid == index.uuid {
                engine.register_vector_space(&index.name, field, space)?;
            }
        }
    }
    Ok(engine)
}

pub(crate) async fn check_space(
    deps: &ReadDeps,
    settings: SearchSettings,
    index: &str,
    field: &str,
    space: &str,
) -> ClusterResult<String> {
    let name = live_serving_name(deps, index).await?;
    let schema = deps
        .coordinator
        .schema(&name)
        .await?
        .ok_or_else(not_ready)?;
    let stored = stored_index(&deps.coordinator, &name, &schema)
        .await?
        .ok_or_else(not_ready)?;
    let metadata = Metadata {
        name: index.to_owned(),
        uuid: stored.index_uuid.clone(),
        config: stored.config,
    };
    let (index, field, space) = (index.to_owned(), field.to_owned(), space.to_owned());
    off_executor(move || {
        let engine = engine(settings, vec![metadata])?;
        engine.register_vector_space(&index, &field, &space)?;
        Ok(stored.index_uuid)
    })
    .await?
}

pub(super) async fn prepare(
    deps: &Arc<ReadDeps>,
    request: &MultiQuery,
    settings: SearchSettings,
    admission: &Admission,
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
    let mut routes = Vec::new();
    let mut indices = Vec::new();
    let mut ids = Vec::new();
    for item in &request.searches {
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
        ids.push(stored.index_uuid.clone());
        routes.push(Route {
            generation: stored.generation,
            bm25: stored.config.bm25.as_ref().map(bm25_value),
            copies,
        });
        indices.push(Metadata {
            name: item.index.clone(),
            uuid: stored.index_uuid,
            config: stored.config,
        });
    }
    let cancel = admission.cancel.clone();
    let permit = admission.permit.clone();
    let request = request.clone();
    let plan = off_executor(move || {
        let _held = permit;
        let engine = engine(settings, indices)?;
        ClusterPlan::new(engine, request, &ids, &cancel).map_err(ClusterError::from)
    })
    .await??;
    Ok((plan, routes))
}
