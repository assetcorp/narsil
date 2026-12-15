use std::sync::Arc;

use super::prepare::PreparedIndex;
use super::swap::FileSwap;
use crate::durability::checkpoint_store::{AdapterStore, CheckpointStore};
use crate::durability::persistence::MemoryPersistence;
use crate::durability::restore::RestoreStaging;
use crate::engine::EngineInner;
use crate::engine::durable::load::load_current_checkpoint;
use crate::engine::durable::load_source::StagedSource;
use crate::engine::durable::metadata::metadata_of;
use crate::engine::durable::reload::segment_bytes_held;
use crate::engine::durable::saved_size::SavedSize;
use crate::engine::index::IndexState;
use crate::engine::memory::constants::LOAD_PROCESS_BYTES_PER_STORED_BYTE;
use crate::engine::memory::require_restore_memory;
use crate::engine::query_suggestions::restore_hooks::{
    after_activate, before_install, publish_without_source_bans,
};
use crate::engine::sync::carry_sync_onto;
use crate::error::{ErrorCode, NarsilError, Result};
use crate::format::manifest::SegmentManifest;
use crate::format::metadata::IndexMetadata;
use crate::index::constants::ARRAY_POSITION_GAP;
use crate::schema::BaseType;

pub(super) enum Staging<'d> {
    Stored(RestoreStaging<'d>),
    Memory(AdapterStore),
}

impl<'d> Staging<'d> {
    pub(super) fn begin(engine: &'d EngineInner, index_name: &str) -> Result<Staging<'d>> {
        match &engine.durable {
            Some(durable) => Ok(Staging::Stored(durable.begin_restore(index_name)?)),
            None => Ok(Staging::Memory(AdapterStore::new(Arc::new(
                MemoryPersistence::new(),
            )))),
        }
    }

    pub(super) fn store(&self) -> &dyn CheckpointStore {
        match self {
            Staging::Stored(staging) => staging,
            Staging::Memory(store) => store,
        }
    }

    pub(super) fn source(&self) -> StagedSource<'_> {
        match self {
            Staging::Stored(staging) => StagedSource::Directory(staging),
            Staging::Memory(store) => StagedSource::Memory(store),
        }
    }

    pub(super) fn discard(&self) {
        if let Staging::Stored(staging) = self {
            let _ = staging.discard();
        }
    }
}

fn holds_string_list_field(index: &IndexState) -> bool {
    index
        .schema
        .fields
        .iter()
        .any(|field| field.field_type.base == BaseType::StringList)
}

fn restored_analysis_stale(index: &IndexState, recorded: &IndexMetadata) -> bool {
    let language = index.analyser().language().clone();
    if recorded.analysis_revision.as_deref() != Some(language.revision()) {
        return true;
    }
    recorded.array_position_gap != Some(f64::from(ARRAY_POSITION_GAP))
        && index.config().track_positions != Some(false)
        && holds_string_list_field(index)
}

fn bytes_held_in_memory(
    source: &StagedSource<'_>,
    index: &IndexState,
    manifest: &SegmentManifest,
) -> Result<u64> {
    let mut bytes = 0u64;
    for partition in &manifest.partitions {
        for segment in &partition.segments {
            bytes = bytes.saturating_add(segment_bytes_held(source, index, &segment.file)?);
        }
    }
    for field in &manifest.vectors {
        for file in &field.files {
            bytes = bytes.saturating_add(file.file.bytes);
        }
        for part in &field.graph_parts {
            bytes = bytes.saturating_add(part.bytes);
        }
    }
    Ok(bytes)
}

pub(super) fn install(
    engine: &EngineInner,
    prepared: PreparedIndex,
    manifest: &SegmentManifest,
    staging: &mut Staging<'_>,
) -> Result<()> {
    let PreparedIndex { index, recorded } = prepared;
    let replaces_index = engine.holds_index(&index.name);
    let source = staging.source();
    let held_bytes = bytes_held_in_memory(&source, &index, manifest)?;
    require_restore_memory(
        &index.name,
        held_bytes.saturating_mul(LOAD_PROCESS_BYTES_PER_STORED_BYTE),
        replaces_index,
    )?;
    load_current_checkpoint(&source, &index, manifest)?;
    activate(engine, index, &recorded, Some(manifest), staging)
}

fn missing_manifest(name: &str) -> NarsilError {
    NarsilError::new(
        ErrorCode::PERSISTENCE_SAVE_FAILED,
        format!("The restore of index \"{name}\" staged its files without a manifest"),
    )
}

pub(super) fn activate(
    engine: &EngineInner,
    index: IndexState,
    recorded: &IndexMetadata,
    manifest: Option<&SegmentManifest>,
    staging: &mut Staging<'_>,
) -> Result<()> {
    before_install(engine, &index)?;
    let admitted = engine.admit_publication()?;
    let previous = engine.index(&index.name).ok();
    let mut metadata = metadata_of(&index, recorded);
    let replaced = match (&previous, &engine.durable) {
        (Some(old), _) => old.log().map(|log| log.metadata(old)),
        (None, Some(durable)) if engine.lifecycle.holds_closed(&index.name) => {
            durable.stored_metadata(&index.name)?
        }
        (None, _) => None,
    };
    if let Some(replaced) = replaced {
        carry_sync_onto(&mut metadata, &replaced)?;
    }
    if let Staging::Stored(staged) = &*staging {
        let manifest = manifest.ok_or_else(|| missing_manifest(&index.name))?;
        metadata.saved_bytes = Some(SavedSize::of(manifest).bytes);
        staged.stage_commit(manifest, &metadata)?;
    }
    index.set_analysis_stale(restored_analysis_stale(&index, recorded));
    index.record_analysis_generation(recorded.analysis_generation.unwrap_or(0));
    let index = Arc::new(index);
    let publishing = crate::engine::registration::check_publication(engine, &index)?;
    let changes = previous
        .as_ref()
        .and_then(|old| old.changes.hold_for_restore());
    let writer = previous.as_ref().map(|old| old.write_lock());
    if let (Staging::Stored(staged), Some(durable), Some(manifest)) =
        (&mut *staging, &engine.durable, manifest)
    {
        let swap = FileSwap {
            engine,
            durable,
            restored: &index,
            previous: previous.as_ref(),
            manifest,
        };
        index.attach_log(swap.run(staged, metadata)?);
    }
    publish_without_source_bans(engine, &index, || {
        engine
            .indexes_mut()
            .insert(index.name.clone(), Arc::clone(&index));
    });
    engine.listing.place(&index.name);
    engine.lifecycle.forget(&index.name);
    engine.lifecycle.touch(&index);
    if let Some(old) = &previous {
        old.retire();
        old.residency.end_swap();
    }
    drop(publishing);
    drop(writer);
    drop(changes);
    drop(admitted);
    if let Staging::Stored(staged) = staging {
        let _ = staged.remove_retired();
    }
    after_activate(engine, &index.name);
    Ok(())
}
