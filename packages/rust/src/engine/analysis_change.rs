use std::sync::Arc;

use super::changes::analysis::{
    AnalysisChange, AnalysisTarget, config_under, holds_fold_marks, holds_target, pending_of,
    pending_target, refused_during_rebalance, resolve_target,
};
use super::changes::drive::{DriveHooks, HoldBeforeSwitch, rebuild_and_switch};
use super::changes::rebuild::Rebuild;
use super::changes::switch::{LayoutSwitch, switch_layout};
use super::changes::{ChangeKind, ChangeTicket};
use super::durable::switch::SwitchFailure;
use super::events::{NarsilEvent, WorkStatus};
use super::fold_marks::change_held_terms;
use super::index::IndexState;
use super::layout::TextLayout;
use super::memory::require_analysis_rebuild_memory;
use super::stats::text_bytes;
use super::sync::notify::{announce_sync_settings, announcing_epoch};
use super::synonyms::prepare_synonyms;
use super::{EngineInner, Narsil};
use crate::error::{ErrorCode, NarsilError, Result};
use crate::format::metadata::IndexMetadata;
use crate::format::metadata_parts::PendingAnalysis;
use crate::index::constants::ARRAY_POSITION_GAP;
use crate::index::partition::Partition;

fn recorded_pending(index: &IndexState) -> Option<PendingAnalysis> {
    index
        .log()
        .and_then(|log| log.metadata(index).pending_analysis)
}

pub(super) fn record_pending(index: &IndexState, pending: Option<PendingAnalysis>) -> Result<()> {
    let Some(log) = index.log() else {
        return Ok(());
    };
    let _writer = index.lock_writes()?;
    let mut metadata = log.metadata(index);
    if metadata.pending_analysis == pending {
        return Ok(());
    }
    metadata.pending_analysis = pending;
    log.write_recorded(metadata)
}

fn next_generation(index: &IndexState) -> u64 {
    let Some(log) = index.log() else {
        return index.analysis_generation().saturating_add(1);
    };
    let metadata = log.metadata(index);
    let pending = metadata
        .pending_analysis
        .map_or(0, |pending| pending.generation);
    metadata
        .analysis_generation
        .unwrap_or(0)
        .max(pending)
        .saturating_add(1)
}

pub(super) fn rebuild_event(
    index: &IndexState,
    status: WorkStatus,
    partitions_rebuilt: usize,
    error: Option<NarsilError>,
) -> NarsilEvent {
    NarsilEvent::AnalysisRebuild {
        index_name: index.name.clone(),
        status,
        partitions_rebuilt,
        partition_count: index.partitions().len(),
        error,
    }
}

pub(super) type Finished<T> = (T, Option<NarsilEvent>);

pub(super) fn announce<T>(
    engine: &EngineInner,
    ticket: ChangeTicket<'_>,
    (result, event): Finished<T>,
) -> T {
    drop(ticket);
    if let Some(event) = event {
        engine.events.emit(event);
    }
    result
}

fn changed_under_change(index_name: &str) -> NarsilError {
    NarsilError::new(
        ErrorCode::ANALYSIS_CHANGE_REPLACED,
        format!(
            "The partitions of index \"{index_name}\" changed while its terms were rebuilt, so try the change again"
        ),
    )
}

pub(super) fn rebuild_under(
    engine: &EngineInner,
    index: &IndexState,
    ticket: &ChangeTicket<'_>,
    target: &AnalysisTarget,
    generation: Option<u64>,
    hold_before_switch: Option<&HoldBeforeSwitch<'_>>,
) -> Finished<Result<(), SwitchFailure>> {
    let partition_count = index.partitions().len();
    engine
        .events
        .emit(rebuild_event(index, WorkStatus::Started, 0, None));
    let rebuild = Rebuild {
        engine,
        index,
        ticket,
        analyser: &target.analyser,
        partition_count,
    };
    let revision = target.language.revision().to_string();
    let record = |metadata: &mut IndexMetadata| {
        if let Some(generation) = generation {
            metadata.analysis_generation = Some(generation);
            metadata.pending_analysis = None;
        }
        metadata.analysis_revision = Some(revision.clone());
        metadata.array_position_gap = Some(f64::from(ARRAY_POSITION_GAP));
    };
    let mut switch = |built: Vec<Arc<Partition>>| {
        let current = index.partitions();
        let synonyms = prepare_synonyms(
            Some(current.synonyms.rules.as_slice()),
            &target.analyser,
            false,
            "",
        )
        .map_err(SwitchFailure::BeforeCommit)?;
        let layout = TextLayout {
            partitions: built,
            analyser: target.analyser.clone(),
            synonyms: Arc::new(synonyms),
            fold_marks: target.fold_marks,
        };
        let config = Arc::new(config_under(&index.config(), target));
        let switched = switch_layout(
            index,
            LayoutSwitch {
                layout,
                config,
                record: &record,
            },
        );
        if switched.is_ok()
            && let Some(generation) = generation
        {
            index.record_analysis_generation(generation);
        }
        switched
    };
    let mut rebuilt = 0;
    let mut progress = |done: usize| rebuilt = done;
    let interrupted = || changed_under_change(&index.name);
    let hooks = DriveHooks {
        progress: &mut progress,
        interrupted: &interrupted,
        hold_before_switch,
        switch: &mut switch,
    };
    let outcome = rebuild_and_switch(&rebuild, hooks);
    let event = match &outcome {
        Ok(()) => {
            index.set_analysis_stale(false);
            rebuild_event(index, WorkStatus::Completed, partition_count, None)
        }
        Err(SwitchFailure::BeforeCommit(error) | SwitchFailure::AtCommit(error)) => {
            rebuild_event(index, WorkStatus::Failed, rebuilt, Some(error.clone()))
        }
    };
    (outcome, Some(event))
}

fn resume(
    engine: &EngineInner,
    index: &IndexState,
    ticket: &ChangeTicket<'_>,
    pending: &PendingAnalysis,
) -> Finished<Result<()>> {
    let checked = pending_target(engine, index, pending).and_then(|target| {
        require_analysis_rebuild_memory(&index.name, text_bytes(index))?;
        Ok(target)
    });
    let target = match checked {
        Ok(target) => target,
        Err(error) => {
            let event = rebuild_event(index, WorkStatus::Failed, 0, Some(error.clone()));
            return (Err(error), Some(event));
        }
    };
    let (outcome, event) = rebuild_under(
        engine,
        index,
        ticket,
        &target,
        Some(pending.generation),
        None,
    );
    (outcome.map_err(SwitchFailure::into_error), event)
}

fn change_index_analysis(
    engine: &EngineInner,
    index: &IndexState,
    change: &AnalysisChange,
) -> Result<bool> {
    if index.changes.is_rebalancing() {
        return Err(refused_during_rebalance(&index.name));
    }
    let target = resolve_target(engine, index, change)?;
    let held = holds_target(&index.config(), &target);
    let unchanged = held && holds_fold_marks(&index.config(), &target);
    if unchanged && !index.changes.runs(ChangeKind::Analysis) {
        return Ok(false);
    }
    if !held {
        let synonyms = index.synonym_set();
        prepare_synonyms(Some(synonyms.rules.as_slice()), &target.analyser, true, "")?;
        require_analysis_rebuild_memory(&index.name, text_bytes(index))?;
    }
    let ticket = index
        .changes
        .claim(ChangeKind::Analysis, &index.name, true)?;
    let rebuild = Rebuild {
        engine,
        index,
        ticket: &ticket,
        analyser: &target.analyser,
        partition_count: 0,
    };
    rebuild.require_current()?;
    if holds_target(&index.config(), &target) {
        let generation = next_generation(index);
        return change_held_terms(index, &target, generation);
    }
    let generation = next_generation(index);
    record_pending(index, Some(pending_of(&target, generation)))?;
    let (outcome, event) = rebuild_under(engine, index, &ticket, &target, Some(generation), None);
    let result = match outcome {
        Ok(()) => Ok(false),
        Err(failure) => {
            let still_owned = !ticket.stopped() && !index.is_retired();
            if matches!(failure, SwitchFailure::BeforeCommit(_))
                && still_owned
                && engine.guard_shutdown().is_ok()
            {
                let _ = record_pending(index, None);
            }
            Err(failure.into_error())
        }
    };
    announce(engine, ticket, (result, event))
}

fn rebuild_index_analysis(engine: &EngineInner, index: &IndexState) -> Result<()> {
    let ticket = index
        .changes
        .claim(ChangeKind::Analysis, &index.name, false)?;
    if let Some(pending) = recorded_pending(index) {
        let finished = resume(engine, index, &ticket, &pending);
        return announce(engine, ticket, finished);
    }
    if !index.analysis_stale() {
        return Ok(());
    }
    let config = index.config();
    let target = AnalysisTarget {
        language: index.analyser().language().clone(),
        tokenizer: config.tokenizer.clone(),
        stop_words: config.stop_words.clone(),
        fold_marks: config.fold_marks,
        analyser: index.analyser(),
    };
    let (outcome, event) = rebuild_under(engine, index, &ticket, &target, None, None);
    announce(
        engine,
        ticket,
        (outcome.map_err(SwitchFailure::into_error), event),
    )
}

pub(crate) fn has_pending_change(index: &IndexState) -> bool {
    recorded_pending(index).is_some()
}

pub(crate) fn rebuild_named(engine: &EngineInner, name: &str) -> Result<()> {
    let mut reached = None;
    let outcome = announcing_epoch(engine, name, || {
        engine.on_current_index(name, |index| {
            reached = Some(index.name.clone());
            rebuild_index_analysis(engine, index)
        })
    });
    if let Some(name) = reached {
        engine.events.wrote(&name);
    }
    outcome
}

pub(crate) fn resume_interrupted_change(engine: &Arc<EngineInner>, index: &Arc<IndexState>) {
    if recorded_pending(index).is_none() {
        return;
    }
    let engine = Arc::clone(engine);
    let index = Arc::clone(index);
    let _ = std::thread::Builder::new()
        .name(format!("narsil-analysis-{}", index.name))
        .spawn(move || {
            let Ok(ticket) = index
                .changes
                .claim(ChangeKind::Analysis, &index.name, false)
            else {
                return;
            };
            if index.is_retired() {
                return;
            }
            let Some(pending) = recorded_pending(&index) else {
                return;
            };
            let finished = announcing_epoch(&engine, &index.name, || {
                resume(&engine, &index, &ticket, &pending)
            });
            let _ = announce(&engine, ticket, finished);
            engine.events.wrote(&index.name);
        });
}

pub(crate) fn resume_interrupted_changes(engine: &Arc<EngineInner>) {
    for index in engine.index_list() {
        resume_interrupted_change(engine, &index);
    }
}

impl Narsil {
    pub fn change_analysis(&self, index: &str, change: &AnalysisChange) -> Result<()> {
        let mut reached = None;
        let outcome = announcing_epoch(&self.inner, index, || {
            self.inner.on_current_index(index, |state| {
                reached = Some(state.name.clone());
                change_index_analysis(&self.inner, state, change)
            })
        });
        if let Some(name) = &reached {
            self.inner.events.wrote(name);
            if outcome.as_ref().is_ok_and(|settings_only| *settings_only) {
                announce_sync_settings(&self.inner, name);
            }
        }
        outcome.map(|_| ())
    }

    pub fn rebuild_analysis(&self, index: &str) -> Result<()> {
        rebuild_named(&self.inner, index)
    }
}
