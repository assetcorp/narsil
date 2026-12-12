mod constants;
mod request;

use std::collections::HashSet;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use narsil::{Map, MultiResult, Value, write_plain_json_into};
use tokio::sync::watch;

use crate::errors::{Outcome, ServerError};
use crate::http::pipeline::{Admission, RouteContext, admit};
use crate::http::respond::{HttpResponse, held_until_sent, json_text};
use crate::options::RequestContext;
use crate::search::{merged_value, query_value};
use crate::state::ServerState;
pub(crate) use constants::MAX_ACTIVE_REQUESTS;
use constants::{MAX_EXPIRY_DELAY_MS, MAX_RESPONSE_BYTES};
use request::{Parsed, parse};

struct Cancel(Arc<AtomicBool>);

impl Drop for Cancel {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Release);
    }
}

fn now_ms() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs_f64()
        * 1000.0
}

fn expired() -> ServerError {
    ServerError::new(403, "FORBIDDEN", "Access expired")
}

async fn permitted(
    state: &ServerState,
    context: Option<&RequestContext>,
    indexes: &[String],
    deadline: &watch::Sender<f64>,
) -> Outcome<()> {
    let Some(context) = context else {
        return Ok(());
    };
    for index in indexes {
        if *deadline.borrow() <= now_ms() {
            return Err(expired());
        }
        let mut check = context.clone();
        check.path = format!("/indexes/{index}/search");
        match admit(state, Some(check)).await {
            Admission::Refused(error) => return Err(error),
            Admission::Allowed(Some(at)) => deadline.send_modify(|expiry| *expiry = expiry.min(at)),
            Admission::Allowed(None) => {}
        }
    }
    if *deadline.borrow() <= now_ms() {
        return Err(expired());
    }
    Ok(())
}

async fn expires(mut expiry: watch::Receiver<f64>) {
    loop {
        let remaining = *expiry.borrow_and_update() - now_ms();
        if remaining <= 0.0 {
            return;
        }
        let wait = Duration::from_millis(remaining.ceil().min(MAX_EXPIRY_DELAY_MS as f64) as u64);
        tokio::select! {
            _=tokio::time::sleep(wait)=>{},
            changed=expiry.changed()=>if changed.is_err(){return},
        }
    }
}

fn check_bytes(text: &str) -> Outcome<()> {
    if text.len() > MAX_RESPONSE_BYTES {
        return Err(ServerError::coded(
            "SEARCH_RESPONSE_TOO_LARGE",
            "The multi-search response exceeds the byte limit",
        ));
    }
    Ok(())
}

fn independent(
    entries: Vec<(String, Option<ServerError>)>,
    results: impl Iterator<Item = Outcome<narsil::QueryResult>>,
) -> Outcome<String> {
    let mut results = results;
    let mut text = String::from(r#"{"results":["#);
    for (at, (index, error)) in entries.into_iter().enumerate() {
        let result = match error {
            Some(error) => Err(error),
            None => results.next().ok_or_else(ServerError::internal)?,
        };
        let mut entry = Map::new();
        entry.insert("index", Value::String(index));
        match result {
            Ok(result) => entry.insert("result", query_value(result)),
            Err(error) => entry.insert(
                "error",
                error
                    .envelope()
                    .as_object()
                    .and_then(|e| e.get("error"))
                    .cloned()
                    .ok_or_else(ServerError::internal)?,
            ),
        };
        if at > 0 {
            text.push(',')
        }
        write_plain_json_into(&mut text, &Value::Object(entry));
        check_bytes(&text)?;
    }
    text.push_str("]}");
    check_bytes(&text)?;
    Ok(text)
}

fn merged(result: narsil::MergedResult) -> Outcome<String> {
    let mut text = String::new();
    write_plain_json_into(&mut text, &merged_value(result));
    check_bytes(&text)?;
    Ok(text)
}

async fn execute<H: Send + Sync + 'static>(
    state: &Arc<ServerState>,
    context: RouteContext,
    deadline: &watch::Sender<f64>,
    cancel: Arc<AtomicBool>,
    held: Arc<H>,
) -> Outcome<String> {
    let shared = Arc::clone(state);
    let work = Arc::clone(&held);
    let raw = context.body.unwrap_or_default();
    let Parsed { request, entries } = state
        .queries
        .run(move || {
            let _held = work;
            parse(&shared, &raw)
        })
        .await
        .ok_or_else(ServerError::internal)??;
    let mut seen = HashSet::new();
    let indexes = entries
        .iter()
        .filter(|(index, _)| seen.insert(index))
        .map(|(index, _)| index.clone())
        .collect::<Vec<_>>();
    let hook = context.hook_context.as_ref();
    permitted(state, hook, &indexes, deadline).await?;
    if request.searches.is_empty() {
        return independent(entries, std::iter::empty());
    }
    #[cfg(feature = "cluster")]
    if let Some(node) = &state.cluster {
        use crate::cluster::served_error;
        use narsil_cluster::node::ClusterMultiResult;
        let mut denied = None;
        let refusal = &mut denied;
        let retry = move || async move {
            if let Err(failure) = permitted(state, hook, &indexes, deadline).await {
                *refusal = Some(failure);
                return Err(narsil_cluster::error::ClusterError::new(
                    "FORBIDDEN",
                    "Access refused",
                ));
            }
            Ok(())
        };
        let answer = node.multi_query_with_access(&request, retry).await;
        if let Some(failure) = denied {
            return Err(failure);
        }
        let answer = answer.map_err(served_error)?;
        return state
            .queries
            .run(move || {
                let _held = held;
                match answer {
                    ClusterMultiResult::Merged(result) => merged(result),
                    ClusterMultiResult::Independent(results) => independent(
                        entries,
                        results.into_iter().map(|e| e.result.map_err(served_error)),
                    ),
                }
            })
            .await
            .ok_or_else(ServerError::internal)?;
    }
    let engine = Arc::clone(&state.engine);
    state
        .queries
        .run(move || {
            let _held = held;
            match engine.multi_query_with_cancel(&request, &cancel)? {
                MultiResult::Merged(result) => merged(result),
                MultiResult::Independent(results) => independent(
                    entries,
                    results
                        .into_iter()
                        .map(|entry| entry.result.map_err(ServerError::from)),
                ),
            }
        })
        .await
        .ok_or_else(ServerError::internal)?
}

pub(crate) async fn answer<H: Send + Sync + Unpin + 'static>(
    state: &Arc<ServerState>,
    context: RouteContext,
    expiry: Option<f64>,
    held: Arc<H>,
) -> Outcome<HttpResponse> {
    let pass = state.multi_gate.try_acquire().ok_or_else(|| {
        ServerError::coded(
            "TOO_MANY_REQUESTS",
            "Too many concurrent multi-search requests",
        )
    })?;
    let held = Arc::new((held, pass));
    let (deadline, receiver) = watch::channel(expiry.unwrap_or(f64::INFINITY));
    let cancel = Cancel(Arc::new(AtomicBool::new(false)));
    let answer = tokio::select! {
        biased;
        _=expires(receiver)=>return Err(expired()),
        answer=Box::pin(execute(state,context,&deadline,Arc::clone(&cancel.0),Arc::clone(&held)))=>answer,
    };
    if *deadline.borrow() <= now_ms() {
        return Err(expired());
    }
    Ok(held_until_sent(json_text(200, answer?), held))
}
