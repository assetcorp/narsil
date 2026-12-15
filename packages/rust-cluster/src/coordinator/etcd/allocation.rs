use std::sync::Arc;

use etcd_client::{Compare, CompareOp, GetOptions, Txn, TxnOp};

use super::EtcdCoordinator;
use super::client::EtcdWrite;
use super::keys::record_name;
use super::watch::{PrefixHandlers, WatchHandle, watch_prefix};
use crate::constants::CONTROLLER_LEASE_KEY;
use crate::coordinator::serialization::{decode_allocation, encode_allocation};
use crate::coordinator::types::{AllocationTable, ExpectedReplicaRegistration, PartitionState};
use crate::coordinator::validation::is_valid_node_id;
use crate::error::ClusterResult;

const GET_ALLOCATION: &str = "getAllocation";
const PUT_ALLOCATION: &str = "putAllocation";

impl EtcdCoordinator {
    pub async fn allocation(&self, index_name: &str) -> ClusterResult<Option<AllocationTable>> {
        self.timed(GET_ALLOCATION, async {
            self.inner.ensure_open()?;
            let found = self
                .inner
                .get(GET_ALLOCATION, self.inner.keys.allocation(index_name), None)
                .await?;
            found
                .kvs()
                .first()
                .map(|entry| decode_allocation(entry.value()))
                .transpose()
        })
        .await
    }

    pub async fn put_allocation(
        &self,
        index_name: &str,
        table: &AllocationTable,
    ) -> ClusterResult<()> {
        self.timed(PUT_ALLOCATION, async {
            self.inner.ensure_open()?;
            let key = self.inner.keys.allocation(index_name);
            let data = encode_allocation(table)?;
            let write = EtcdWrite {
                key: &key,
                value_bytes: data.len(),
                expected_bytes: 0,
            };
            self.inner.guarded_put(PUT_ALLOCATION, &write, data).await?;
            Ok(())
        })
        .await
    }

    pub async fn put_allocation_guarded(
        &self,
        index_name: &str,
        table: &AllocationTable,
        expected_version: Option<f64>,
        writer_node_id: &str,
        replica: Option<&ExpectedReplicaRegistration>,
    ) -> ClusterResult<bool> {
        self.timed(
            PUT_ALLOCATION,
            self.write_guarded_allocation(
                index_name,
                table,
                expected_version,
                writer_node_id,
                replica,
            ),
        )
        .await
    }

    async fn write_guarded_allocation(
        &self,
        index_name: &str,
        table: &AllocationTable,
        expected_version: Option<f64>,
        writer_node_id: &str,
        replica: Option<&ExpectedReplicaRegistration>,
    ) -> ClusterResult<bool> {
        self.inner.ensure_open()?;
        if writer_node_id.is_empty()
            || replica.is_some_and(|replica| !is_valid_node_id(&replica.node_id))
        {
            return Ok(false);
        }
        let key = self.inner.keys.allocation(index_name);
        let data = encode_allocation(table)?;
        let first = match expected_version {
            None => Compare::create_revision(key.clone(), CompareOp::Equal, 0),
            Some(expected) => {
                let found = self.inner.get(GET_ALLOCATION, key.clone(), None).await?;
                let Some(stored) = found.kvs().first() else {
                    return Ok(false);
                };
                if decode_allocation(stored.value())?.version != expected {
                    return Ok(false);
                }
                Compare::mod_revision(key.clone(), CompareOp::Equal, stored.mod_revision())
            }
        };
        let mut compares = vec![
            first,
            Compare::value(
                self.inner.keys.lease(CONTROLLER_LEASE_KEY),
                CompareOp::Equal,
                writer_node_id.as_bytes().to_vec(),
            ),
        ];
        if let Some(replica) = replica {
            compares.push(Compare::create_revision(
                self.inner.keys.node(&replica.node_id),
                CompareOp::Greater,
                0,
            ));
            compares.push(Compare::value(
                self.inner.keys.node_started_at(&replica.node_id),
                CompareOp::Equal,
                replica.started_at.as_bytes().to_vec(),
            ));
        }
        let write = EtcdWrite {
            key: &key,
            value_bytes: data.len(),
            expected_bytes: 0,
        };
        let txn = Txn::new()
            .when(compares)
            .and_then(vec![TxnOp::put(key.clone(), data, None)]);
        let response = self.inner.guarded_txn(PUT_ALLOCATION, &write, txn).await?;
        Ok(response.succeeded())
    }

    pub async fn delete_allocation(&self, index_name: &str) -> ClusterResult<()> {
        self.timed("deleteAllocation", async {
            self.inner.ensure_open()?;
            self.inner
                .delete("deleteAllocation", self.inner.keys.allocation(index_name))
                .await?;
            Ok(())
        })
        .await
    }

    pub async fn list_allocations(&self) -> ClusterResult<Vec<String>> {
        self.timed("listAllocations", async {
            self.inner.ensure_open()?;
            let prefix = self.inner.keys.allocation_prefix();
            let options = GetOptions::new().with_prefix().with_keys_only();
            let found = self
                .inner
                .get("listAllocations", prefix.as_bytes(), Some(options))
                .await?;
            let mut names: Vec<String> = found
                .kvs()
                .iter()
                .filter_map(|entry| {
                    record_name(&String::from_utf8_lossy(entry.key()), &prefix).map(str::to_string)
                })
                .collect();
            names.sort();
            Ok(names)
        })
        .await
    }

    pub async fn watch_allocation<F>(&self, handler: F) -> ClusterResult<WatchHandle>
    where
        F: Fn(AllocationTable) + Send + Sync + 'static,
    {
        let handler = Arc::new(handler);
        let prefix = self.inner.keys.allocation_prefix();
        let put_prefix = prefix.clone();
        let handlers = PrefixHandlers {
            put: Box::new(move |key, value| {
                if record_name(key, &put_prefix).is_some() {
                    handler(decode_allocation(value)?);
                }
                Ok(())
            }),
            delete: Box::new(|_| Ok(())),
        };
        watch_prefix(&self.inner, prefix, handlers).await
    }

    pub async fn partition_state(
        &self,
        index_name: &str,
        partition_id: u64,
    ) -> ClusterResult<PartitionState> {
        self.timed("getPartitionState", async {
            self.inner.ensure_open()?;
            let key = self.inner.keys.partition(index_name, partition_id);
            let found = self.inner.get("getPartitionState", key, None).await?;
            match found.kvs().first() {
                None => Ok(PartitionState::Unassigned),
                Some(entry) => PartitionState::parse(&String::from_utf8_lossy(entry.value())),
            }
        })
        .await
    }

    pub async fn put_partition_state(
        &self,
        index_name: &str,
        partition_id: u64,
        state: PartitionState,
    ) -> ClusterResult<()> {
        self.timed("putPartitionState", async {
            self.inner.ensure_open()?;
            let key = self.inner.keys.partition(index_name, partition_id);
            self.inner
                .put("putPartitionState", key, state.as_str())
                .await?;
            Ok(())
        })
        .await
    }
}
