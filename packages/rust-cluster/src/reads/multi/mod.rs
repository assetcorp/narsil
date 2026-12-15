mod exchange;
mod groups;
mod placement;
mod ranking;
mod stats;

use super::{ReadDeps, query_conversion::local_params_to_wire};
use crate::constants::{MAX_MULTI_CANDIDATES, SEARCH_CONTEXT_KEEP_ALIVE_MS};
use crate::data::blocking::off_executor;
use crate::error::{ClusterError, ClusterResult, codes};
use crate::query::{dfs_stats::StatsAnswer, wire_query::WireQuery};
use exchange::{Address, Budget, Source};
use narsil::partitions::{QueryEmbeddings, RemoteDocuments};
use narsil::{Map, MergedResult, MultiQuery, Ranking, ScoringMode, Value};
pub(crate) use placement::check_space;
mod settings;
pub(crate) use settings::SearchSettings;
use std::collections::{BTreeMap, HashSet};
use std::future::Future;
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};
use tokio::sync::OwnedSemaphorePermit;

struct Target {
    params: WireQuery,
    fetch_vectors: bool,
    hybrid: bool,
    sources: Vec<Source>,
    stats: Vec<StatsAnswer>,
    global: Option<Value>,
    fields: BTreeMap<String, String>,
}

fn malformed() -> ClusterError {
    ClusterError::new(
        codes::TRANSPORT_DECODE_FAILED,
        "Invalid merged search answer",
    )
}
fn capacity() -> ClusterError {
    ClusterError::new(
        codes::SEARCH_WORK_CAP_EXCEEDED,
        "Merged search exceeds the request budget",
    )
}
fn not_ready() -> ClusterError {
    ClusterError::new(
        codes::MULTI_SEARCH_NOT_READY,
        "A compatible set of partition copies is unavailable",
    )
}

fn retryable(error: &ClusterError) -> bool {
    matches!(
        error.code(),
        codes::QUERY_NO_ACTIVE_REPLICA
            | codes::QUERY_ROUTING_FAILED
            | codes::QUERY_NODE_TIMEOUT
            | codes::SEARCH_CONTEXT_MISSING
            | codes::ANALYSIS_GENERATION_MISSING
            | "SEARCH_STATE_MOVED"
    )
}

struct Admission {
    identities: Vec<String>,
    embeddings: Arc<QueryEmbeddings>,
    cancel: Arc<AtomicBool>,
    permit: Arc<OwnedSemaphorePermit>,
}
impl Drop for Admission {
    fn drop(&mut self) {
        self.cancel.store(true, Ordering::Release)
    }
}

pub(crate) async fn merged<F, Fut>(
    deps: &Arc<ReadDeps>,
    request: &MultiQuery,
    retry: F,
    permit: Arc<OwnedSemaphorePermit>,
) -> ClusterResult<MergedResult>
where
    F: FnOnce() -> Fut,
    Fut: Future<Output = ClusterResult<()>>,
{
    let mut admission = Admission {
        identities: Vec::with_capacity(request.searches.len()),
        embeddings: Arc::default(),
        cancel: Arc::new(AtomicBool::new(false)),
        permit,
    };
    let mut budget = Budget::default();
    let mut first = HashSet::new();
    if request.searches.iter().any(|t| !first.insert(&t.index)) {
        return Err(ClusterError::new(
            codes::CONFIG_INVALID,
            "Merged searches require distinct indexes",
        ));
    }
    match attempt(deps, request, &mut admission, &mut budget, false).await {
        Err(error) if retryable(&error) => {
            retry().await?;
            attempt(deps, request, &mut admission, &mut budget, true).await
        }
        other => other,
    }
}

async fn open(
    addresses: Vec<Address>,
    body: &Map,
    budget: &mut Budget,
) -> ClusterResult<(Source, Map)> {
    let mut last = not_ready();
    for address in addresses {
        match address.open(body.clone(), budget).await {
            Err(error) if retryable(&error) => last = error,
            other => return other,
        }
    }
    Err(last)
}

async fn attempt(
    deps: &Arc<ReadDeps>,
    request: &MultiQuery,
    admission: &mut Admission,
    budget: &mut Budget,
    retry: bool,
) -> ClusterResult<MergedResult> {
    let (plan, routes) = placement::prepare(deps, request, admission, retry).await?;
    if !retry {
        budget.work = plan.work_limit();
    }
    let mut targets = Vec::new();
    let mut total = 0usize;
    let mut stale = false;
    for (i, route) in routes.into_iter().enumerate() {
        let mut params = local_params_to_wire(&plan.params(i));
        if let Some(group) = params.group.as_mut()
            && request
                .merge
                .as_ref()
                .and_then(|m| m.group.as_ref())
                .is_some_and(|g| g.reduce.is_some())
        {
            group.max_per_group = crate::constants::MAX_LIMIT;
        }
        params.analysis_generation = Some(route.generation);
        params.index_bm25 = route.bm25;
        if let Some(vector) = params.vector.as_mut() {
            vector.rescore_window = plan.rescore_window();
        }
        let fields = request.searches[i].field_map.clone().unwrap_or_default();
        let collect = plan.legs(i).contains(&false) && params.scoring == ScoringMode::Dfs;
        let body = [
            ("params", params.to_value()),
            (
                "fieldMap",
                Value::Object(
                    fields
                        .iter()
                        .map(|(k, v)| (k.clone(), Value::String(v.clone())))
                        .collect(),
                ),
            ),
            ("collectStats", Value::Bool(collect)),
            ("keepAliveMs", Value::from(SEARCH_CONTEXT_KEEP_ALIVE_MS)),
        ]
        .into_iter()
        .collect();
        let mut sources = Vec::new();
        let mut stats = Vec::new();
        for copies in route.copies {
            total += 1;
            if total > MAX_MULTI_CANDIDATES {
                return Err(capacity());
            }
            let (source, mut answer) = open(copies, &body, budget).await?;
            let Some(Value::Bool(flag)) = answer.get("analysisStale") else {
                return Err(malformed());
            };
            stale |= *flag;
            if collect {
                stats.push(stats::decode(answer.remove("stats"))?);
            }
            sources.push(source);
        }
        targets.push(Target {
            params,
            fetch_vectors: plan.fetch_vectors(i),
            hybrid: plan.legs(i).len() == 2,
            sources,
            stats,
            global: None,
            fields,
        });
    }
    let merge = request.merge.clone().unwrap_or_default();
    let shared = merge.ranking != Some(Ranking::Rank) && merge.sort.is_none();
    stats::collect(&mut targets, shared, budget).await?;
    let mut rankings = Vec::new();
    let mut remote = Vec::new();
    for (i, target) in targets.iter().enumerate() {
        let mut documents = RemoteDocuments::default();
        let start = rankings.len();
        for &vector in plan.legs(i) {
            let mut list = ranking::search(target, i, vector, plan.after(i), budget).await?;
            if merge.ranking == Some(Ranking::Rank) && !list.group_hits.is_empty() {
                list.ranks = groups::ranks(target, &list, budget).await?;
            }
            rankings.push(list);
        }
        ranking::prefetch(
            target,
            &request.searches[i],
            &merge,
            &rankings[start..],
            &mut documents,
            budget,
        )
        .await?;
        remote.push(documents);
    }
    let cancel = admission.cancel.clone();
    let permit = admission.permit.clone();
    let (page, mut remote) = off_executor(move || {
        let _held = permit;
        let page = plan.select(&mut remote, rankings, total, stale, &cancel)?;
        Ok::<_, ClusterError>((page, remote))
    })
    .await??;
    if merge.rerank.is_some() {
        for target in &targets {
            if let Some(first) = target.sources.first() {
                let address = &first.address;
                super::embedding::require_current_index(deps, &address.index, &address.uuid)
                    .await?;
            }
        }
    }
    for (i, target) in targets.iter().enumerate() {
        ranking::fetch_page(
            target,
            &request.searches[i],
            page.ids(i),
            &mut remote[i],
            budget,
        )
        .await?;
    }
    for target in targets {
        for source in target.sources {
            source.close().await;
        }
    }
    let cancel = admission.cancel.clone();
    let permit = admission.permit.clone();
    Ok(off_executor(move || {
        let _held = permit;
        page.finish(remote, &cancel)
    })
    .await??)
}
