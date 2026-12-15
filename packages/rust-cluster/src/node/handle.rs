use std::sync::{Arc, Weak};

use super::config::{ClusterNodeConfig, rerank_host_of, validate_config};
use super::member::{NodeInner, Phase, node_error};
use crate::controller::{Controller, lock};
use crate::error::{ClusterResult, codes};

pub struct ClusterNode {
    pub(super) inner: Arc<NodeInner>,
}

impl ClusterNode {
    /// Returns a node that has yet to join, from `config`.
    ///
    /// # Errors
    ///
    /// Fails with `CONFIG_INVALID` where the registration holds no role, an unknown role, an empty address, or an
    /// invalid node id, where `data` holds settings for a node without the `data` role or none for a node with it,
    /// where a timing value is zero, where `in_flight_write_fraction` is not above 0 and at most 1, or where the rerank
    /// timeout or window falls outside its range. Fails with `RERANK_CONFIG_INVALID` where a rerank adapter's name is
    /// empty.
    pub fn new(mut config: ClusterNodeConfig) -> ClusterResult<ClusterNode> {
        validate_config(&config)?;
        let rerank = rerank_host_of(&config)?;
        if let Some(data) = &mut config.data {
            data.embedding_adapters
                .append(&mut config.embedding_adapters);
        }
        let multi = super::multi::MultiSearch::new(&config)?;
        Ok(ClusterNode {
            inner: Arc::new_cyclic(|this| NodeInner::new(config, rerank, multi, Weak::clone(this))),
        })
    }

    pub fn node_id(&self) -> &str {
        self.inner.node_id()
    }

    pub fn is_controller(&self) -> bool {
        self.inner
            .controller
            .as_ref()
            .is_some_and(Controller::is_active)
    }

    pub async fn start(&self) -> ClusterResult<()> {
        let _turn = self.inner.lifecycle.lock().await;
        let node_id = self.node_id();
        {
            let mut phase = lock(&self.inner.phase);
            match *phase {
                Phase::Idle => *phase = Phase::Joining,
                Phase::Shutdown => {
                    return Err(node_error(
                        codes::NODE_NOT_JOINED,
                        format!("Node '{node_id}' has been shut down and cannot rejoin"),
                        node_id,
                    ));
                }
                Phase::Joining | Phase::Active => {
                    return Err(node_error(
                        codes::NODE_ALREADY_JOINED,
                        format!("Node '{node_id}' has already joined the cluster"),
                        node_id,
                    ));
                }
            }
        }
        match self.inner.join().await {
            Ok(()) => {
                *lock(&self.inner.phase) = Phase::Active;
                Ok(())
            }
            Err(error) => {
                self.inner.leave().await;
                let mut phase = lock(&self.inner.phase);
                if *phase == Phase::Joining {
                    *phase = Phase::Idle;
                }
                Err(error)
            }
        }
    }

    pub async fn shutdown(&self) {
        self.inner.stopping.send_replace(true);
        self.inner.stop_waiting();
        self.inner.operations.drain().await;
        let _turn = self.inner.lifecycle.lock().await;
        let earlier = std::mem::replace(&mut *lock(&self.inner.phase), Phase::Shutdown);
        if earlier != Phase::Shutdown {
            self.inner.leave().await;
            self.inner.multi.settings.shutdown();
        }
    }
}
