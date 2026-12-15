use super::Narsil;
use super::changes::ChangeKind;
use super::durable::checkpoint_now;
use super::durable::log::PendingLog;
use super::index::IndexState;
use super::sync::notify::announcing_epoch;
use super::sync::renew_epoch_locked;
use crate::error::Result;
use crate::index::partition::Partition;

fn layout_change_runs(index: &IndexState) -> bool {
    index.changes.runs(ChangeKind::Rebalance) || index.changes.runs(ChangeKind::Analysis)
}

fn track_every_document(
    index: &IndexState,
    partitions: &[std::sync::Arc<Partition>],
) -> Result<()> {
    for partition in partitions {
        let snapshot = partition.snapshot();
        for entry in &snapshot.segments {
            for ordinal in (0..entry.capacity()).filter(|&ordinal| !entry.is_removed(ordinal)) {
                index.changes.track_write(&entry.id_of(ordinal)?)?;
            }
        }
    }
    Ok(())
}

fn remove_every_vector(index: &IndexState) -> Result<()> {
    for entry in index.vectors.fields() {
        entry.field.shared.cancel_cold_hold(true);
        let generation = entry.field.shared.current();
        let ids: Vec<String> = generation
            .live_ordinals()
            .into_iter()
            .filter_map(|ordinal| generation.doc_id(ordinal).map(str::to_string))
            .collect();
        drop(generation);
        for id in &ids {
            entry.field.remove(id)?;
        }
    }
    Ok(())
}

fn compact_every_vector_field(index: &IndexState) -> Result<()> {
    for entry in index.vectors.fields() {
        entry.field.compact()?;
    }
    Ok(())
}

fn clear_index(index: &IndexState) -> Result<()> {
    {
        let _writer = index.lock_writes()?;
        drop(PendingLog::begin(index.log())?);
        renew_epoch_locked(index)?;
        let partitions = index.partitions();
        if layout_change_runs(index) {
            track_every_document(index, &partitions)?;
        }
        remove_every_vector(index)?;
        index.publish(|| {
            for partition in partitions.iter() {
                partition.write(|snapshot| snapshot.clear());
            }
            Ok(())
        })?;
        compact_every_vector_field(index)?;
    }
    checkpoint_now(index)
}

impl Narsil {
    pub fn clear(&self, index: &str) -> Result<()> {
        announcing_epoch(&self.inner, index, || {
            let writable = self.inner.writable_index(index)?;
            let state = std::sync::Arc::clone(writable.index());
            let outcome = clear_index(&state);
            drop(writable);
            self.inner.events.wrote(&state.name);
            self.inner.events.check_watermark(&state);
            outcome
        })
    }
}
