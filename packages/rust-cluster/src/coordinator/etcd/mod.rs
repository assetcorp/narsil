mod allocation;
mod client;
mod config;
mod endpoints;
mod keys;
mod leases;
mod named_leases;
mod registration;
mod requests;
mod timing;
mod values;
mod watch;

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

pub use config::{EtcdAuthConfig, EtcdCoordinatorConfig, EtcdTlsConfig, WatchErrorHandler};
use etcd_client::{Compare, CompareOp, Txn, TxnOp};
pub use timing::CoordinatorRequestFigure;
pub use watch::WatchHandle;

use self::client::{WriteGuard, connect_and_probe};
use self::endpoints::EndpointPool;
use self::keys::{CoordinatorKeys, record_name};
use self::leases::LeaseManager;
use self::registration::{RegistrationKeys, write_node_registration};
use self::watch::{PrefixHandlers, watch_prefix, watcher_limit_error};
use super::serialization::decode_registration;
use super::types::{NodeEvent, NodeRegistration, RegistrationLease};
use super::validation::validate_node_id;
use crate::constants::MAX_WATCHERS;
use crate::error::{ClusterError, ClusterResult, codes};

type StopSender = tokio::sync::watch::Sender<bool>;

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

pub(crate) struct Inner {
    pool: Arc<EndpointPool>,
    keys: CoordinatorKeys,
    guard: WriteGuard,
    leases: LeaseManager,
    lease_operations: tokio::sync::RwLock<()>,
    ttl_seconds: u64,
    closed: AtomicBool,
    watchers: Mutex<HashMap<u64, StopSender>>,
    next_watcher: AtomicU64,
    on_watch_error: Option<WatchErrorHandler>,
}

impl Inner {
    fn is_shut_down(&self) -> bool {
        self.closed.load(Ordering::Acquire)
    }

    fn ensure_open(&self) -> ClusterResult<()> {
        if self.is_shut_down() {
            return Err(ClusterError::new(
                codes::CONFIG_INVALID,
                "Coordinator has been shut down",
            ));
        }
        Ok(())
    }

    fn claim_watch_slot(&self, stop: StopSender) -> ClusterResult<u64> {
        let mut watchers = lock(&self.watchers);
        self.ensure_open()?;
        if watchers.len() >= MAX_WATCHERS {
            return Err(watcher_limit_error(watchers.len()));
        }
        let slot = self.next_watcher.fetch_add(1, Ordering::Relaxed);
        watchers.insert(slot, stop);
        Ok(slot)
    }

    fn release_watch_slot(&self, slot: u64) {
        lock(&self.watchers).remove(&slot);
    }
}

pub struct EtcdCoordinator {
    inner: Arc<Inner>,
}

impl EtcdCoordinator {
    pub async fn connect(config: EtcdCoordinatorConfig) -> ClusterResult<EtcdCoordinator> {
        config::validate(&config)?;
        let keys = CoordinatorKeys::new(&config.key_prefix);
        let pool = connect_and_probe(&config, &keys.node_prefix()).await?;
        let inner = Inner {
            pool: Arc::new(pool),
            keys,
            guard: WriteGuard::new(config.max_request_bytes),
            leases: LeaseManager::default(),
            lease_operations: tokio::sync::RwLock::new(()),
            ttl_seconds: config.node_heartbeat_ttl_seconds.max(1),
            closed: AtomicBool::new(false),
            watchers: Mutex::new(HashMap::new()),
            next_watcher: AtomicU64::new(0),
            on_watch_error: config.on_watch_error,
        };
        Ok(EtcdCoordinator {
            inner: Arc::new(inner),
        })
    }

    pub async fn register_node(&self, registration: &NodeRegistration) -> ClusterResult<()> {
        self.timed("registerNode", async {
            let _active = self.inner.lease_operations.read().await;
            self.inner.ensure_open()?;
            validate_node_id(&registration.node_id)?;
            let keys = RegistrationKeys {
                key: self.inner.keys.node(&registration.node_id),
                started_at_key: self.inner.keys.node_started_at(&registration.node_id),
            };
            write_node_registration(&self.inner, keys, registration).await
        })
        .await
    }

    pub async fn deregister_node(&self, node_id: &str) -> ClusterResult<()> {
        self.timed("deregisterNode", self.remove_registration(node_id))
            .await
    }

    async fn remove_registration(&self, node_id: &str) -> ClusterResult<()> {
        let _active = self.inner.lease_operations.read().await;
        self.inner.ensure_open()?;
        validate_node_id(node_id)?;
        let key = self.inner.keys.node(node_id);
        let _exclusive = self.inner.leases.exclusively(&key).await;
        let entry = self.inner.leases.remove(&key);
        self.inner.leases.forget_holder(&key);
        if let Some(entry) = entry {
            entry.lease.revoke().await;
        }
        let txn = Txn::new()
            .when(vec![Compare::create_revision(
                key.clone(),
                CompareOp::Greater,
                -1,
            )])
            .and_then(vec![
                TxnOp::delete(self.inner.keys.node_started_at(node_id), None),
                TxnOp::delete(key, None),
            ]);
        self.inner.txn("deregisterNode", txn).await?;
        Ok(())
    }

    pub fn registration_lease(&self, node_id: &str) -> Option<RegistrationLease> {
        if self.inner.is_shut_down() {
            return None;
        }
        self.inner
            .leases
            .holder(&self.inner.keys.node(node_id))?
            .held_for()
    }

    pub async fn confirm_registration_lease(&self, node_id: &str) -> Option<RegistrationLease> {
        self.timed("confirmRegistrationLease", async {
            if self.inner.is_shut_down() {
                return None;
            }
            let holder = self.inner.leases.holder(&self.inner.keys.node(node_id))?;
            let _ = holder.keepalive_once().await;
            holder.held_for()
        })
        .await
    }

    pub async fn list_nodes(&self) -> ClusterResult<Vec<NodeRegistration>> {
        self.timed("listNodes", async {
            self.inner.ensure_open()?;
            let prefix = self.inner.keys.node_prefix();
            let listing = self
                .inner
                .get(
                    "listNodes",
                    prefix.as_bytes(),
                    Some(etcd_client::GetOptions::new().with_prefix()),
                )
                .await?;
            listing
                .kvs()
                .iter()
                .filter(|entry| {
                    record_name(&String::from_utf8_lossy(entry.key()), &prefix).is_some()
                })
                .map(|entry| decode_registration(entry.value()))
                .collect()
        })
        .await
    }

    pub async fn watch_nodes<F>(&self, handler: F) -> ClusterResult<WatchHandle>
    where
        F: Fn(NodeEvent) + Send + Sync + 'static,
    {
        let prefix = self.inner.keys.node_prefix();
        let handler = Arc::new(handler);
        let on_put = Arc::clone(&handler);
        let put_prefix = prefix.clone();
        let deleted_prefix = prefix.clone();
        let handlers = PrefixHandlers {
            put: Box::new(move |key, value| {
                if record_name(key, &put_prefix).is_some() {
                    on_put(NodeEvent::Joined(decode_registration(value)?));
                }
                Ok(())
            }),
            delete: Box::new(move |key| {
                if let Some(node_id) = record_name(key, &deleted_prefix) {
                    handler(NodeEvent::Left(node_id.to_string()));
                }
                Ok(())
            }),
        };
        watch_prefix(&self.inner, prefix, handlers).await
    }

    pub async fn shutdown(&self) {
        self.timed("shutdown", async {
            if self.inner.closed.swap(true, Ordering::AcqRel) {
                return;
            }
            let watchers: Vec<StopSender> = lock(&self.inner.watchers)
                .drain()
                .map(|(_, stop)| stop)
                .collect();
            for stop in watchers {
                stop.send_replace(true);
            }
            let _exclusive = self.inner.lease_operations.write().await;
            self.inner.leases.revoke_all().await;
        })
        .await
    }
}
