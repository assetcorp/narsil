use super::{capacity, malformed};
use crate::constants::{
    MAX_MULTI_CANDIDATES, MAX_MULTI_RESPONSE_BYTES, MAX_SAFE_INTEGER, MAX_SEARCH_CONTEXT_ID_LENGTH,
};
use crate::error::{ClusterError, ClusterResult, codes};
use crate::message::message_types;
use crate::reads::{
    ReadDeps,
    decode_room::refuse_decode_without_room,
    node_messaging::{
        SendFailureContext, decoded_answer, read_rejection_of, request, send_to_node,
    },
};
use narsil::{Map, Value};
use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering},
};
use std::time::Duration;

#[derive(Default)]
pub(super) struct Budget {
    pub work: u64,
    bytes: Arc<AtomicUsize>,
    candidates: usize,
}

impl Budget {
    pub fn charge(&mut self, units: usize) -> ClusterResult<()> {
        self.candidates = self.candidates.saturating_add(units);
        if self.candidates > MAX_MULTI_CANDIDATES {
            return Err(capacity());
        }
        Ok(())
    }

    fn charge_bytes(used: &AtomicUsize, bytes: usize) -> ClusterResult<()> {
        let before = used.fetch_add(bytes, Ordering::Relaxed);
        if before.saturating_add(bytes) > MAX_MULTI_RESPONSE_BYTES {
            return Err(ClusterError::new(
                "SEARCH_RESPONSE_TOO_LARGE",
                "Merged partition replies exceed the response budget",
            ));
        }
        Ok(())
    }
}

#[derive(Clone)]
pub(super) struct Address {
    pub deps: Arc<ReadDeps>,
    pub index: String,
    pub uuid: String,
    pub partition: u32,
    pub node: String,
}

pub(super) struct Source {
    pub address: Address,
    id: Option<String>,
}

impl Drop for Source {
    fn drop(&mut self) {
        if let Some(id) = self.id.take()
            && let Ok(runtime) = tokio::runtime::Handle::try_current()
        {
            let address = self.address.clone();
            runtime.spawn(async move {
                let pending = address.send("close", Map::new(), Some(&id), 0, None);
                let _ = tokio::time::timeout(address.timeout(), pending).await;
            });
        }
    }
}

struct Reply {
    opened: Option<Source>,
    used: u64,
    body: Map,
}

impl Address {
    fn timeout(&self) -> Duration {
        Duration::from_millis(self.deps.query.partition_timeout_ms)
    }
    async fn send(
        &self,
        operation: &str,
        body: Map,
        id: Option<&str>,
        limit: u64,
        bytes: Option<&AtomicUsize>,
    ) -> ClusterResult<Reply> {
        let mut payload: Map = [
            ("indexName", Value::from(self.index.as_str())),
            ("indexUuid", Value::from(self.uuid.as_str())),
            ("operation", Value::from(operation)),
            ("partitionId", Value::from(self.partition)),
            ("body", Value::Object(body)),
            ("workLimit", Value::from(limit)),
        ]
        .into_iter()
        .collect();
        if let Some(id) = id {
            payload.insert("contextId", Value::from(id));
        }
        let message = request(&self.deps, message_types::QUERY_MULTI, &payload)?;
        let failure = SendFailureContext {
            message: format!("Could not reach node '{}' for merged search", self.node),
            index_name: Some(self.index.clone()),
        };
        let answer = send_to_node(&self.deps, &self.node, &message, &failure).await?;
        if answer.source_id != self.node || answer.request_id != message.request_id {
            return Err(malformed());
        }
        if let Some(used) = bytes {
            Budget::charge_bytes(used, answer.payload.len())?;
        }
        refuse_decode_without_room(&self.deps, &answer.payload).map_err(|failure| failure.error)?;
        let mut result = decoded_answer(&answer).map_err(|_| malformed())?;
        if answer.message_type == "query.multi.error" {
            if result.get("code").and_then(Value::as_str).is_none() {
                return Err(malformed());
            }
            return Err(read_rejection_of(&result, &self.node, &self.index).error);
        }
        if answer.message_type != message_types::QUERY_MULTI_RESULT
            || ["operation", "indexName", "indexUuid", "partitionId"]
                .iter()
                .any(|field| result.get(field) != payload.get(field))
        {
            return Err(malformed());
        }
        let Some(Value::String(context)) = result.remove("contextId") else {
            return Err(malformed());
        };
        if context.is_empty()
            || context.len() > MAX_SEARCH_CONTEXT_ID_LENGTH
            || id.is_some_and(|s| s != context)
        {
            return Err(malformed());
        }
        let opened = id.is_none().then(|| Source {
            address: self.clone(),
            id: Some(context),
        });
        let Some(Value::Object(body)) = result.remove("body") else {
            return Err(malformed());
        };
        let Some(Value::Number(used)) = result.remove("workUsed") else {
            return Err(malformed());
        };
        if used.fract() != 0.0
            || !(0.0..=limit as f64).contains(&used)
            || operation == "close" && !body.is_empty()
        {
            return Err(malformed());
        }
        Ok(Reply {
            opened,
            body,
            used: used as u64,
        })
    }

    pub async fn open(self, body: Map, budget: &mut Budget) -> ClusterResult<(Source, Map)> {
        let limit = std::mem::take(&mut budget.work).min(MAX_SAFE_INTEGER);
        let timeout = self.timeout();
        let bytes = budget.bytes.clone();
        let pending =
            tokio::spawn(async move { self.send("open", body, None, limit, Some(&bytes)).await });
        let reply = tokio::time::timeout(timeout, pending)
            .await
            .map_err(|_| timed_out())?
            .map_err(|_| malformed())??;
        budget.work = limit - reply.used;
        Ok((reply.opened.ok_or_else(malformed)?, reply.body))
    }
}

fn timed_out() -> ClusterError {
    ClusterError::new(
        codes::QUERY_NODE_TIMEOUT,
        "A merged search partition timed out",
    )
}

impl Source {
    pub async fn send(
        &self,
        operation: &str,
        body: Map,
        budget: &mut Budget,
    ) -> ClusterResult<Map> {
        let limit = std::mem::take(&mut budget.work);
        let pending = self.address.send(
            operation,
            body,
            self.id.as_deref(),
            limit,
            Some(&budget.bytes),
        );
        let reply = tokio::time::timeout(self.address.timeout(), pending)
            .await
            .map_err(|_| timed_out())??;
        budget.work = limit - reply.used;
        Ok(reply.body)
    }

    pub async fn close(mut self) {
        let pending = self
            .address
            .send("close", Map::new(), self.id.as_deref(), 0, None);
        if let Ok(Ok(_)) = tokio::time::timeout(self.address.timeout(), pending).await {
            self.id = None;
        }
    }
}
