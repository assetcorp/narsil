use super::checkpoint::{CheckpointPlan, build_checkpoint};
use super::log::IndexLog;
use crate::engine::index::IndexState;
use crate::error::NarsilError;
use crate::format::metadata::IndexMetadata;

pub(crate) enum SwitchFailure {
    BeforeCommit(NarsilError),
    AtCommit(NarsilError),
}

impl SwitchFailure {
    pub(crate) fn into_error(self) -> NarsilError {
        match self {
            SwitchFailure::BeforeCommit(error) | SwitchFailure::AtCommit(error) => error,
        }
    }
}

pub(crate) fn checkpoint_switch(
    index: &IndexState,
    log: &IndexLog,
    metadata: IndexMetadata,
) -> Result<(), SwitchFailure> {
    let mut writer = log
        .backing()
        .begin_checkpoint(&index.name)
        .map_err(SwitchFailure::BeforeCommit)?;
    let partitions = index.partitions();
    let applied = log.applied_seq_nos();
    let plan = CheckpointPlan {
        applied: &applied,
        metadata,
        limits: log.limits(),
        upgraded: None,
    };
    let mut built = build_checkpoint(&mut writer, index, &partitions, plan)
        .map_err(SwitchFailure::BeforeCommit)?;
    let backing = log.backing();
    writer
        .commit(&built.manifest, &built.metadata, &mut || {
            built.adopt_vectors(backing, index)
        })
        .map_err(SwitchFailure::AtCommit)?;
    built.read_paged_from(backing);
    log.remember(built.metadata.clone());
    log.record_saved(built.saved.clone());
    log.checkpointed();
    built.apply(&partitions);
    Ok(())
}
