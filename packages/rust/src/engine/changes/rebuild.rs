use std::sync::Arc;

use super::ChangeTicket;
use super::replaced;
use crate::analysis::Analyser;
use crate::engine::EngineInner;
use crate::engine::constants::REBUILD_CHUNK_DOCUMENTS;
use crate::engine::index::IndexState;
use crate::error::{ErrorCode, NarsilError, Result};
use crate::index::indexed::{IndexedDocument, IndexingOptions, index_document};
use crate::index::partition::{Partition, PartitionSnapshot};
use crate::index::segment::SegmentEntry;
use crate::value::Map;

pub(crate) struct Rebuild<'a> {
    pub(crate) engine: &'a EngineInner,
    pub(crate) index: &'a IndexState,
    pub(crate) ticket: &'a ChangeTicket<'a>,
    pub(crate) analyser: &'a Analyser,
    pub(crate) partition_count: usize,
}

fn first_free_segment_id(snapshots: &[Arc<PartitionSnapshot>]) -> u64 {
    snapshots
        .iter()
        .map(|snapshot| snapshot.next_segment_id)
        .max()
        .unwrap_or(0)
}

impl Rebuild<'_> {
    pub(crate) fn require_current(&self) -> Result<()> {
        self.engine.guard_shutdown()?;
        if self.index.is_retired() {
            return Err(NarsilError::new(
                ErrorCode::INDEX_NOT_FOUND,
                format!(
                    "Index \"{}\" was dropped or replaced while its partitions were rebuilt",
                    self.index.name
                ),
            ));
        }
        if self.ticket.stopped() {
            return Err(replaced(&self.index.name));
        }
        Ok(())
    }

    fn indexed(&self, document: &Map) -> Result<IndexedDocument> {
        index_document(
            document,
            &self.index.schema,
            &IndexingOptions {
                analyser: self.analyser,
                collect_surfaces: self.index.collect_surfaces,
            },
        )
    }

    pub(crate) fn build(
        &self,
        source: &[Arc<PartitionSnapshot>],
        progress: &mut dyn FnMut(usize),
    ) -> Result<Vec<Arc<Partition>>> {
        let first_segment_id = first_free_segment_id(source);
        let mut built: Vec<PartitionSnapshot> = (0..self.partition_count.max(1))
            .map(|_| {
                let mut snapshot = PartitionSnapshot::new(self.index.track_positions);
                snapshot.next_segment_id = first_segment_id;
                snapshot
            })
            .collect();
        let mut since_check = 0usize;
        for (done, snapshot) in source.iter().enumerate() {
            for entry in &snapshot.segments {
                for ordinal in entry.live_ordinals() {
                    let id = entry.id_of(ordinal)?.into_owned();
                    let routed = self.index.route(&id, built.len());
                    let Some(target) = built.get_mut(routed) else {
                        continue;
                    };
                    if target.has(&id)? {
                        continue;
                    }
                    let document = entry.document(ordinal)?;
                    let indexed = self.indexed(&document)?;
                    target.append(id, document, indexed, &|entry| {
                        self.index.freeze_entry(entry)
                    })?;
                    since_check += 1;
                    if since_check >= REBUILD_CHUNK_DOCUMENTS {
                        since_check = 0;
                        self.require_current()?;
                    }
                }
            }
            progress(done + 1);
        }
        self.require_current()?;
        for snapshot in &mut built {
            snapshot.end_batch()?;
        }
        Ok(built
            .into_iter()
            .map(|snapshot| Arc::new(Partition::new(snapshot)))
            .collect())
    }

    pub(crate) fn apply_written(
        &self,
        built: &[Arc<Partition>],
        current: &[Arc<Partition>],
        ids: &[String],
    ) -> Result<()> {
        let analyse = |document: &Map| self.indexed(document);
        let freeze = |entry: &SegmentEntry| self.index.freeze_entry(entry);
        for id in ids {
            if let Some(at) = self.index.locate(built, id)?
                && let Some(partition) = built.get(at)
            {
                partition.write(|snapshot| snapshot.remove(id, &analyse))?;
            }
            let Some(at) = self.index.locate(current, id)? else {
                continue;
            };
            let Some(document) = current
                .get(at)
                .map(|partition| partition.snapshot().document(id))
                .transpose()?
                .flatten()
            else {
                continue;
            };
            let indexed = self.indexed(&document)?;
            let routed = self.index.route(id, built.len());
            if let Some(target) = built.get(routed) {
                target.write(|snapshot| snapshot.append(id.clone(), document, indexed, &freeze))?;
            }
        }
        Ok(())
    }
}

pub(crate) fn document_total(partitions: &[Arc<Partition>]) -> u64 {
    partitions
        .iter()
        .map(|partition| partition.snapshot().document_count())
        .sum()
}
