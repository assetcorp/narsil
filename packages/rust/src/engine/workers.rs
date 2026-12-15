use super::constants::LARGEST_SAFE_INTEGER;
use crate::error::{ErrorCode, NarsilError, Result};
use crate::value::Value;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum MainCopyQueries {
    #[default]
    Lone,
    None,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct WorkerConfig {
    pub enabled: Option<bool>,
    pub count: Option<u64>,
    pub promotion_threshold: Option<u64>,
    pub idle_timeout_ms: Option<u64>,
    pub main_copy_queries: Option<MainCopyQueries>,
}

fn require_positive_safe_integer(field: &str, value: Option<u64>) -> Result<()> {
    match value {
        Some(value) if value == 0 || value > LARGEST_SAFE_INTEGER => Err(NarsilError::new(
            ErrorCode::CONFIG_INVALID,
            format!("{field} must be a positive safe integer, got {value}"),
        )
        .with_details([("field", Value::from(field)), ("value", Value::from(value))])),
        _ => Ok(()),
    }
}

pub(crate) fn validate_workers(
    workers: Option<&WorkerConfig>,
    lifecycle_idle_timeout_ms: Option<u64>,
) -> Result<()> {
    let Some(workers) = workers else {
        return Ok(());
    };
    require_positive_safe_integer("workers.count", workers.count)?;
    require_positive_safe_integer("workers.promotionThreshold", workers.promotion_threshold)?;
    require_positive_safe_integer("workers.idleTimeoutMs", workers.idle_timeout_ms)?;
    match (workers.idle_timeout_ms, lifecycle_idle_timeout_ms) {
        (Some(drop_after), Some(close_after)) if drop_after > close_after => Err(NarsilError::new(
            ErrorCode::CONFIG_INVALID,
            format!(
                "workers.idleTimeoutMs must be at most lifecycle.idleTimeoutMs, so that an index drops its copies before it closes, got {drop_after} and {close_after}"
            ),
        )
        .with_details([
            ("workersIdleTimeoutMs", Value::from(drop_after)),
            ("lifecycleIdleTimeoutMs", Value::from(close_after)),
        ])),
        _ => Ok(()),
    }
}
