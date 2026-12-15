use std::sync::Arc;

use super::analysis_change::{announce, rebuild_under, record_pending};
use super::changes::analysis::{
    AnalysisChange, holds_target, pending_of, pending_target, resolve_config_target,
};
use super::changes::drive::KeepCurrent;
use super::changes::hold::HeldRun;
use super::changes::rebuild::Rebuild;
use super::changes::{ChangeKind, replaced};
use super::durable::switch::{SwitchFailure, checkpoint_switch};
use super::fold_marks::switch_fold_marks;
use super::index::IndexState;
use super::memory::require_analysis_rebuild_memory;
use super::stats::text_bytes;
use super::sync::notify::{announce_sync_settings, announcing_epoch};
use super::synonyms::prepare_synonyms;
use super::{EngineInner, Narsil};
use crate::config::IndexConfig;
use crate::error::{ErrorCode, NarsilError, Result};
use crate::format::metadata_parts::{NamedAnalysis, PendingAnalysis};

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct PendingAnalysisChange {
    pub generation: u64,
    pub language: String,
    pub tokenizer: Option<String>,
    pub stop_words: Option<String>,
    pub stop_word_list: Option<Vec<String>>,
    pub fold_marks: Option<bool>,
}

impl PendingAnalysisChange {
    fn recorded(&self) -> PendingAnalysis {
        let stop_word_list = self.stop_word_list.as_ref().map(|words| {
            let mut list = words.clone();
            list.sort_unstable();
            list.dedup();
            list
        });
        PendingAnalysis {
            generation: self.generation,
            language: self.language.clone(),
            analysis: NamedAnalysis {
                tokenizer: self.tokenizer.clone(),
                stop_words: self.stop_words.clone(),
                stop_word_list,
                fold_marks: self.fold_marks,
            },
        }
    }
}

pub struct HeldAnalysisChanges<'a> {
    engine: &'a Arc<EngineInner>,
}

impl<'a> HeldAnalysisChanges<'a> {
    pub fn new(engine: &'a Narsil) -> HeldAnalysisChanges<'a> {
        HeldAnalysisChanges {
            engine: &engine.inner,
        }
    }

    pub fn check_analysis_change(
        &self,
        index: &str,
        config: &IndexConfig,
        change: &AnalysisChange,
    ) -> Result<PendingAnalysisChange> {
        check_analysis_change(self.engine, index, config, change)
    }

    pub fn build_held_analysis(&self, index: &str, pending: &PendingAnalysisChange) -> Result<()> {
        build_held_analysis(self.engine, index, pending.recorded())
    }

    pub fn held_analysis_is_built(&self, index: &str, generation: u64) -> bool {
        self.engine
            .open_index_named(index)
            .and_then(|state| state.changes.held_run())
            .is_some_and(|run| run.pending.generation == generation && run.is_built())
    }

    pub fn analysis_generation(&self, index: &str) -> Option<u64> {
        self.engine
            .open_index_named(index)
            .map(|state| current_generation(&state))
    }

    pub fn release_held_analysis(&self, index: &str, generation: u64) -> Result<()> {
        release_held_analysis(self.engine, index, generation)
    }

    pub fn drop_held_analysis(&self, index: &str) -> Result<()> {
        drop_held_analysis(self.engine, index)
    }

    pub fn stamp_analysis_generation(&self, index: &str, generation: u64) -> Result<()> {
        stamp_analysis_generation(self.engine, index, generation)
    }
}

fn current_generation(index: &IndexState) -> u64 {
    index.analysis_generation()
}

fn serves(run: &HeldRun, pending: &PendingAnalysis) -> bool {
    run.pending == *pending
}

fn start_failed(index_name: &str, error: &std::io::Error) -> NarsilError {
    NarsilError::new(
        ErrorCode::INTERNAL_ERROR,
        format!("The analysis change of index \"{index_name}\" could not start a thread: {error}"),
    )
}

fn drive_held(engine: &EngineInner, index: &IndexState, run: &HeldRun) -> Result<()> {
    let ticket = index
        .changes
        .claim(ChangeKind::Analysis, &index.name, true)?;
    if run.is_stopped() {
        return announce(engine, ticket, (Err(replaced(&index.name)), None));
    }
    let finished = {
        let target = pending_target(engine, index, &run.pending);
        let checked = target.and_then(|target| {
            let rebuild = Rebuild {
                engine,
                index,
                ticket: &ticket,
                analyser: &target.analyser,
                partition_count: 0,
            };
            rebuild.require_current()?;
            record_pending(index, Some(run.pending.clone()))?;
            Ok(target)
        });
        match checked {
            Err(error) => (Err(error), None),
            Ok(_) if run.is_stopped() => (Err(replaced(&index.name)), None),
            Ok(target) if holds_target(&index.config(), &target) => {
                let outcome = run
                    .wait_for_release(&ticket, &index.name, &mut || Ok(()))
                    .map_err(SwitchFailure::into_error)
                    .and_then(|()| {
                        switch_fold_marks(index, &target, run.pending.generation)
                            .map_err(SwitchFailure::into_error)
                    });
                if outcome.is_ok() {
                    announce_sync_settings(engine, &index.name);
                }
                (outcome, None)
            }
            Ok(target) => {
                let hold = |keep_current: &mut KeepCurrent<'_>| {
                    run.wait_for_release(&ticket, &index.name, keep_current)
                };
                let generation = Some(run.pending.generation);
                let (outcome, event) =
                    rebuild_under(engine, index, &ticket, &target, generation, Some(&hold));
                (outcome.map_err(SwitchFailure::into_error), event)
            }
        }
    };
    announce(engine, ticket, finished)
}

fn start_held_run(
    engine: &Arc<EngineInner>,
    index: &Arc<IndexState>,
    pending: PendingAnalysis,
) -> Result<Option<Arc<HeldRun>>> {
    if current_generation(index) >= pending.generation {
        return Ok(None);
    }
    if let Some(previous) = index.changes.held_run()
        && serves(&previous, &pending)
    {
        return Ok(Some(previous));
    }
    let target = pending_target(engine, index, &pending)?;
    let synonyms = index.synonym_set();
    prepare_synonyms(Some(synonyms.rules.as_slice()), &target.analyser, true, "")?;
    if !holds_target(&index.config(), &target) {
        require_analysis_rebuild_memory(&index.name, text_bytes(index))?;
    }
    let started = Arc::new(HeldRun::new(pending));
    let (run, replaced) = index.changes.hold_run(Arc::clone(&started));
    if !Arc::ptr_eq(&run, &started) {
        return Ok(Some(run));
    }
    if let Some(previous) = replaced {
        previous.stop();
    }
    let thread_engine = Arc::clone(engine);
    let thread_index = Arc::clone(index);
    let thread_run = Arc::clone(&run);
    let spawned = std::thread::Builder::new()
        .name(format!("narsil-held-analysis-{}", index.name))
        .spawn(move || {
            let outcome = announcing_epoch(&thread_engine, &thread_index.name, || {
                drive_held(&thread_engine, &thread_index, &thread_run)
            });
            thread_index.changes.forget_held_run(&thread_run);
            thread_run.finish(outcome);
            thread_engine.events.wrote(&thread_index.name);
        });
    if let Err(error) = spawned {
        let error = start_failed(&index.name, &error);
        index.changes.forget_held_run(&run);
        run.finish(Err(error.clone()));
        return Err(error);
    }
    Ok(Some(run))
}

pub(crate) fn check_analysis_change(
    engine: &EngineInner,
    name: &str,
    config: &IndexConfig,
    change: &AnalysisChange,
) -> Result<PendingAnalysisChange> {
    let target = resolve_config_target(engine, name, config, change)?;
    prepare_synonyms(config.synonyms.as_deref(), &target.analyser, true, "")?;
    let PendingAnalysis {
        generation,
        language,
        analysis,
    } = pending_of(&target, 0);
    Ok(PendingAnalysisChange {
        generation,
        language,
        tokenizer: analysis.tokenizer,
        stop_words: analysis.stop_words,
        stop_word_list: analysis.stop_word_list,
        fold_marks: analysis.fold_marks,
    })
}

pub(crate) fn build_held_analysis(
    engine: &Arc<EngineInner>,
    name: &str,
    pending: PendingAnalysis,
) -> Result<()> {
    let index = engine.open_index(name)?;
    if let Some(running) = index.changes.held_run()
        && serves(&running, &pending)
    {
        return running.wait_ready();
    }
    match start_held_run(engine, &index, pending)? {
        Some(run) => run.wait_ready(),
        None => Ok(()),
    }
}

pub(crate) fn release_held_analysis(
    engine: &EngineInner,
    name: &str,
    generation: u64,
) -> Result<()> {
    let Some(run) = engine
        .open_index_named(name)
        .and_then(|index| index.changes.held_run())
    else {
        return Ok(());
    };
    if run.pending.generation != generation {
        return Ok(());
    }
    run.release();
    run.wait_finished()
}

pub(crate) fn drop_held_analysis(engine: &EngineInner, name: &str) -> Result<()> {
    let Some(index) = engine.open_index_named(name) else {
        return Ok(());
    };
    let held = index.changes.held_run();
    if let Some(run) = &held {
        run.stop();
    }
    let ticket = match index.changes.claim(ChangeKind::Analysis, &index.name, true) {
        Ok(ticket) => Some(ticket),
        Err(error) if error.code() == ErrorCode::PARTITION_REBALANCING_BACKPRESSURE => None,
        Err(error) => return Err(error),
    };
    let cleared = match index.is_retired() {
        true => Ok(()),
        false => record_pending(&index, None),
    };
    drop(ticket);
    if let Some(run) = held {
        let _ = run.wait_finished();
    }
    cleared
}

pub(crate) fn stamp_analysis_generation(
    engine: &EngineInner,
    name: &str,
    generation: u64,
) -> Result<()> {
    let index = engine.open_index(name)?;
    let _writer = index.lock_writes()?;
    let Some(log) = index.log() else {
        if index.analysis_generation() < generation {
            index.record_analysis_generation(generation);
        }
        return Ok(());
    };
    let mut metadata = log.metadata(&index);
    if metadata.analysis_generation.unwrap_or(0) >= generation {
        return Ok(());
    }
    metadata.analysis_generation = Some(generation);
    metadata.pending_analysis = None;
    checkpoint_switch(&index, log, metadata).map_err(SwitchFailure::into_error)
}
