use std::collections::BTreeMap;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::Arc;

use narsil::coordination::RerankHost;
use narsil::{EmbeddingAdapter, QuerySuggestionsConfig, RerankAdapter, Value};

use crate::backups::{ClusterBackupConfig, validate_backup_config};
use crate::constants::{
    DEFAULT_CONTROLLER_LEASE_TTL_MS, DEFAULT_IN_FLIGHT_WRITE_FRACTION,
    DEFAULT_NODE_HEARTBEAT_INTERVAL_MS, DEFAULT_NODE_LEFT_DELAY_MS,
    DEFAULT_QUERY_PARTITION_TIMEOUT_MS, DEFAULT_STANDBY_RETRY_MS,
};
use crate::coordinator::etcd::EtcdCoordinator;
use crate::coordinator::{NodeRegistration, validate_node_id};
use crate::data::DataNodeConfig;
use crate::error::{ClusterError, ClusterResult, codes};
use crate::transport::NodeTransport;

const DATA_ROLE: &str = "data";
const KNOWN_ROLES: [&str; 3] = [DATA_ROLE, "coordinator", "controller"];

pub type NodeErrorHandler = Arc<dyn Fn(&ClusterError) + Send + Sync>;

pub(crate) fn report_failure(on_error: Option<&NodeErrorHandler>, error: &ClusterError) {
    if let Some(on_error) = on_error {
        let _ = catch_unwind(AssertUnwindSafe(|| on_error(error)));
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ControllerTiming {
    pub lease_ttl_ms: u64,
    pub standby_retry_ms: u64,
    pub node_left_delay_ms: u64,
}

impl Default for ControllerTiming {
    fn default() -> ControllerTiming {
        ControllerTiming {
            lease_ttl_ms: DEFAULT_CONTROLLER_LEASE_TTL_MS,
            standby_retry_ms: DEFAULT_STANDBY_RETRY_MS,
            node_left_delay_ms: DEFAULT_NODE_LEFT_DELAY_MS,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ClusterQueryConfig {
    pub allow_partial_results: bool,
    pub partition_timeout_ms: u64,
}

impl Default for ClusterQueryConfig {
    fn default() -> ClusterQueryConfig {
        ClusterQueryConfig {
            allow_partial_results: true,
            partition_timeout_ms: DEFAULT_QUERY_PARTITION_TIMEOUT_MS,
        }
    }
}

#[derive(Clone, Default)]
pub struct ClusterRerankConfig {
    pub adapters: BTreeMap<String, Arc<dyn RerankAdapter>>,
    pub timeout_ms: Option<u64>,
    pub max_window: Option<usize>,
}

pub struct ClusterNodeConfig {
    pub coordinator: Arc<EtcdCoordinator>,
    pub transport: Arc<dyn NodeTransport>,
    pub registration: NodeRegistration,
    pub controller: ControllerTiming,
    pub data: Option<DataNodeConfig>,
    pub embedding_adapters: BTreeMap<String, Arc<dyn EmbeddingAdapter>>,
    /// How often the node writes its registration again.
    pub heartbeat_interval_ms: u64,
    pub in_flight_write_fraction: f64,
    pub query: ClusterQueryConfig,
    pub backups: Option<ClusterBackupConfig>,
    pub rerank: ClusterRerankConfig,
    pub query_suggestions: Option<QuerySuggestionsConfig>,
    pub on_error: Option<NodeErrorHandler>,
}

impl ClusterNodeConfig {
    pub fn new(
        coordinator: Arc<EtcdCoordinator>,
        transport: Arc<dyn NodeTransport>,
        registration: NodeRegistration,
    ) -> ClusterNodeConfig {
        ClusterNodeConfig {
            coordinator,
            transport,
            registration,
            controller: ControllerTiming::default(),
            data: None,
            embedding_adapters: BTreeMap::new(),
            heartbeat_interval_ms: DEFAULT_NODE_HEARTBEAT_INTERVAL_MS,
            in_flight_write_fraction: DEFAULT_IN_FLIGHT_WRITE_FRACTION,
            query: ClusterQueryConfig::default(),
            backups: None,
            rerank: ClusterRerankConfig::default(),
            query_suggestions: None,
            on_error: None,
        }
    }
}

fn invalid(message: impl Into<String>) -> ClusterError {
    ClusterError::new(codes::CONFIG_INVALID, message)
}

fn require_positive(value: u64, name: &str) -> ClusterResult<()> {
    if value == 0 {
        return Err(invalid(format!(
            "ClusterNodeConfig.{name} must be a positive number of milliseconds"
        ))
        .with_detail(name, Value::Number(0.0)));
    }
    Ok(())
}

pub(crate) fn rerank_host_of(config: &ClusterNodeConfig) -> ClusterResult<Arc<RerankHost>> {
    let data = config.data.as_ref();
    let timeout_ms = config
        .rerank
        .timeout_ms
        .or_else(|| data.and_then(|data| data.engine.rerank_timeout_ms));
    let max_window = config
        .rerank
        .max_window
        .or_else(|| data.and_then(|data| data.engine.max_rerank_window));
    let host = RerankHost::new(timeout_ms, max_window)?;
    let data_adapters = data.into_iter().flat_map(|data| &data.rerank_adapters);
    for (name, adapter) in data_adapters.chain(&config.rerank.adapters) {
        host.register(name, Arc::clone(adapter))?;
    }
    Ok(Arc::new(host))
}

pub(crate) fn validate_config(config: &ClusterNodeConfig) -> ClusterResult<()> {
    let registration = &config.registration;
    validate_node_id(&registration.node_id)?;
    if registration.address.is_empty() {
        return Err(invalid(
            "ClusterNodeConfig.registration.address must not be empty",
        ));
    }
    if registration.roles.is_empty() {
        return Err(invalid(
            "ClusterNodeConfig.registration.roles must contain at least one role",
        ));
    }
    for role in &registration.roles {
        if !KNOWN_ROLES.contains(&role.as_str()) {
            return Err(invalid(format!("Invalid role: '{role}'"))
                .with_detail("role", Value::String(role.clone())));
        }
    }
    let holds_data_role = registration.roles.iter().any(|role| role == DATA_ROLE);
    if holds_data_role != config.data.is_some() {
        let message = if holds_data_role {
            "ClusterNodeConfig.data must hold the local engine's settings for a node with the data role"
        } else {
            "ClusterNodeConfig.data must be absent for a node without the data role"
        };
        return Err(invalid(message).with_detail("role", Value::String(DATA_ROLE.to_string())));
    }
    if config
        .data
        .as_ref()
        .is_some_and(|data| data.log_retention_bytes == 0)
    {
        return Err(invalid(
            "ClusterNodeConfig.data.log_retention_bytes must be a positive number of bytes",
        )
        .with_detail("data.log_retention_bytes", Value::Number(0.0)));
    }
    require_positive(config.controller.lease_ttl_ms, "controller.lease_ttl_ms")?;
    require_positive(
        config.controller.standby_retry_ms,
        "controller.standby_retry_ms",
    )?;
    let fraction = config.in_flight_write_fraction;
    if !(fraction > 0.0 && fraction <= 1.0) {
        return Err(invalid(
            "ClusterNodeConfig.in_flight_write_fraction must be above 0 and at most 1",
        )
        .with_detail("in_flight_write_fraction", Value::Number(fraction)));
    }
    if let Some(backups) = &config.backups {
        validate_backup_config(backups)?;
    }
    if config
        .data
        .as_ref()
        .is_some_and(|data| data.engine.query_suggestions.is_some())
    {
        return Err(invalid(
            "ClusterNodeConfig.data.engine.query_suggestions must be None, because a cluster node counts searches with ClusterNodeConfig.query_suggestions",
        ));
    }
    require_positive(config.heartbeat_interval_ms, "heartbeat_interval_ms")?;
    require_positive(
        config.query.partition_timeout_ms,
        "query.partition_timeout_ms",
    )
}
