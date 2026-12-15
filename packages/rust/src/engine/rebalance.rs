use std::sync::Arc;

use super::changes::ChangeKind;
use super::changes::drive::{DriveHooks, rebuild_and_switch};
use super::changes::rebuild::Rebuild;
use super::changes::switch::{LayoutSwitch, switch_layout};
use super::events::NarsilEvent;
use super::index::IndexState;
use super::sync::notify::announcing_epoch;
use super::{EngineInner, Narsil};
use crate::config::{DEFAULT_MAX_PARTITIONS, MAX_PARTITIONS};
use crate::error::{ErrorCode, NarsilError, Result};
use crate::index::partition::Partition;
use crate::value::Value;

fn capacity_exceeded(message: String) -> NarsilError {
    NarsilError::new(ErrorCode::PARTITION_CAPACITY_EXCEEDED, message)
}

fn require_target(index: &IndexState, target: usize) -> Result<()> {
    if target == 0 {
        return Err(capacity_exceeded(format!(
            "Target partition count must be a positive integer, got {target}"
        ))
        .with_details([("targetPartitionCount", Value::from(target))]));
    }
    let ceiling = index
        .config()
        .partitions
        .and_then(|limits| limits.max_partitions)
        .unwrap_or(DEFAULT_MAX_PARTITIONS)
        .min(MAX_PARTITIONS);
    if target as u64 > ceiling {
        return Err(capacity_exceeded(format!(
            "Target partition count ({target}) is above the maximum of {ceiling} partitions"
        ))
        .with_details([
            ("targetPartitionCount", Value::from(target)),
            ("maxPartitions", Value::from(ceiling)),
        ]));
    }
    Ok(())
}

fn require_no_pending_analysis(index: &IndexState) -> Result<()> {
    let pending = index
        .log()
        .is_some_and(|log| log.metadata(index).pending_analysis.is_some());
    if !pending {
        return Ok(());
    }
    Err(NarsilError::new(
        ErrorCode::PARTITION_REBALANCING_BACKPRESSURE,
        format!(
            "Index \"{}\" is changing its analysis settings, so try the rebalance again once the change ends",
            index.name
        ),
    )
    .with_details([("indexName", Value::from(index.name.as_str()))]))
}

fn changed_under_rebalance(index_name: &str) -> NarsilError {
    NarsilError::new(
        ErrorCode::PARTITION_REBALANCING_BACKPRESSURE,
        format!(
            "The partitions of index \"{index_name}\" changed while the rebalance ran, so try the rebalance again"
        ),
    )
}

fn rebalance_index(
    engine: &EngineInner,
    index: &IndexState,
    target: usize,
) -> Result<Option<usize>> {
    require_target(index, target)?;
    let ticket = index
        .changes
        .claim(ChangeKind::Rebalance, &index.name, false)?;
    require_no_pending_analysis(index)?;
    let layout = index.partitions();
    let old_count = layout.len();
    if target == old_count {
        return Ok(None);
    }
    ticket.set_rebalance_target(target);
    let rebuild = Rebuild {
        engine,
        index,
        ticket: &ticket,
        analyser: &layout.analyser,
        partition_count: target,
    };
    let interrupted = || changed_under_rebalance(&index.name);
    let mut switch = |built: Vec<Arc<Partition>>| {
        let current = index.partitions();
        let record = |_: &mut crate::format::metadata::IndexMetadata| {};
        switch_layout(
            index,
            LayoutSwitch {
                layout: current.with_partitions(built),
                config: index.config(),
                record: &record,
            },
        )
    };
    let hooks = DriveHooks {
        progress: &mut |_| {},
        interrupted: &interrupted,
        hold_before_switch: None,
        switch: &mut switch,
    };
    rebuild_and_switch(&rebuild, hooks).map_err(|failure| failure.into_error())?;
    Ok(Some(old_count))
}

impl Narsil {
    pub fn rebalance(&self, index: &str, target_partition_count: usize) -> Result<()> {
        let mut reached = None;
        let outcome = announcing_epoch(&self.inner, index, || {
            self.inner.on_current_index(index, |state| {
                reached = Some(std::sync::Arc::clone(state));
                rebalance_index(&self.inner, state, target_partition_count)
            })
        });
        let Some(state) = reached else {
            return outcome.map(|_| ());
        };
        if let Ok(Some(old_count)) = outcome {
            self.inner.events.emit(NarsilEvent::PartitionRebalance {
                index_name: state.name.clone(),
                old_count,
                new_count: target_partition_count,
            });
            self.inner
                .plugins
                .partition_split(&state.name, old_count, target_partition_count);
            self.inner.events.check_watermark(&state);
        }
        self.inner.events.wrote(&state.name);
        outcome.map(|_| ())
    }
}
