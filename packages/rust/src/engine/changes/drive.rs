use std::sync::Arc;

use super::rebuild::{Rebuild, document_total};
use crate::engine::constants::REBUILD_SWITCH_BACKLOG_DOCUMENTS;
use crate::engine::durable::switch::SwitchFailure;
use crate::engine::layout::TextLayout;
use crate::error::NarsilError;
use crate::index::partition::Partition;

fn same_partitions(left: &TextLayout, right: &TextLayout) -> bool {
    left.len() == right.len()
        && left
            .iter()
            .zip(right.iter())
            .all(|(left, right)| Arc::ptr_eq(left, right))
}

pub(crate) type KeepCurrent<'a> = dyn FnMut() -> Result<(), SwitchFailure> + 'a;

pub(crate) type HoldBeforeSwitch<'a> =
    dyn Fn(&mut KeepCurrent<'_>) -> Result<(), SwitchFailure> + 'a;

pub(crate) struct DriveHooks<'a> {
    pub(crate) progress: &'a mut dyn FnMut(usize),
    pub(crate) interrupted: &'a dyn Fn() -> NarsilError,
    pub(crate) hold_before_switch: Option<&'a HoldBeforeSwitch<'a>>,
    pub(crate) switch: &'a mut dyn FnMut(Vec<Arc<Partition>>) -> Result<(), SwitchFailure>,
}

fn apply_since_last<'a>(
    rebuild: &'a Rebuild<'a>,
    source: &'a TextLayout,
    built: &'a [Arc<Partition>],
    interrupted: &'a dyn Fn() -> NarsilError,
) -> impl FnMut() -> Result<(), SwitchFailure> + 'a {
    move || {
        let index = rebuild.index;
        let writer = index.write_lock();
        rebuild
            .require_current()
            .map_err(SwitchFailure::BeforeCommit)?;
        let current = index.partitions();
        if !same_partitions(source, &current) {
            return Err(SwitchFailure::BeforeCommit(interrupted()));
        }
        let written = rebuild.ticket.drain();
        drop(writer);
        rebuild
            .apply_written(built, &current, &written)
            .map_err(SwitchFailure::BeforeCommit)
    }
}

pub(crate) fn rebuild_and_switch(
    rebuild: &Rebuild<'_>,
    hooks: DriveHooks<'_>,
) -> Result<(), SwitchFailure> {
    let index = rebuild.index;
    let (source, snapshots) = {
        let _writer = index.write_lock();
        rebuild
            .require_current()
            .map_err(SwitchFailure::BeforeCommit)?;
        rebuild.ticket.start_tracking();
        let source = index.partitions();
        let snapshots: Vec<_> = source
            .iter()
            .map(|partition| partition.snapshot())
            .collect();
        (source, snapshots)
    };
    let built = rebuild
        .build(&snapshots, hooks.progress)
        .map_err(SwitchFailure::BeforeCommit)?;
    drop(snapshots);
    if let Some(hold_before_switch) = hooks.hold_before_switch {
        let mut keep_current = apply_since_last(rebuild, &source, &built, hooks.interrupted);
        hold_before_switch(&mut keep_current)?;
    }
    loop {
        let writer = index.write_lock();
        rebuild
            .require_current()
            .map_err(SwitchFailure::BeforeCommit)?;
        let current = index.partitions();
        if !same_partitions(&source, &current) {
            return Err(SwitchFailure::BeforeCommit((hooks.interrupted)()));
        }
        let written = rebuild.ticket.drain();
        if written.len() <= REBUILD_SWITCH_BACKLOG_DOCUMENTS {
            rebuild
                .apply_written(&built, &current, &written)
                .map_err(SwitchFailure::BeforeCommit)?;
            if document_total(&built) != document_total(&current) {
                return Err(SwitchFailure::BeforeCommit((hooks.interrupted)()));
            }
            let switched = (hooks.switch)(built);
            drop(writer);
            return switched;
        }
        drop(writer);
        rebuild
            .apply_written(&built, &current, &written)
            .map_err(SwitchFailure::BeforeCommit)?;
    }
}
