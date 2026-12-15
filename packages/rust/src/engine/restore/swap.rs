use std::sync::Arc;

use crate::config::Storage;
use crate::durability::restore::RestoreStaging;
use crate::engine::EngineInner;
use crate::engine::durable::Durable;
use crate::engine::durable::log::IndexLog;
use crate::engine::durable::saved_size::SavedSize;
use crate::engine::index::IndexState;
use crate::engine::index_lifecycle::{ClosedEntry, ClosedIndex, closed_facts};
use crate::error::Result;
use crate::format::manifest::SegmentManifest;
use crate::format::metadata::IndexMetadata;

pub(super) struct FileSwap<'a> {
    pub(super) engine: &'a EngineInner,
    pub(super) durable: &'a Durable,
    pub(super) restored: &'a IndexState,
    pub(super) previous: Option<&'a Arc<IndexState>>,
    pub(super) manifest: &'a SegmentManifest,
}

impl FileSwap<'_> {
    fn reopens_text(&self) -> bool {
        self.durable.holds_directory() && self.restored.config().text_storage == Some(Storage::Disk)
    }

    fn release_files(&self) {
        if let Some(previous) = self.previous {
            previous.residency.begin_swap();
            previous.empty_partitions();
            previous.vectors.release_files();
        }
        if self.reopens_text() {
            self.restored.empty_partitions();
        }
    }

    fn set_aside(&self, closed: ClosedIndex) {
        let name = &self.restored.name;
        let _ = self.durable.release_logs(name);
        let lifecycle = &self.engine.lifecycle;
        let reopens = self
            .previous
            .map_or(0, |previous| previous.residency.reopen_count());
        lifecycle.record_closed(name, ClosedEntry::new(closed, reopens));
        self.engine.indexes_mut().remove(name);
        if let Some(previous) = self.previous {
            previous.retire();
        }
        lifecycle.changed.notify_all();
        if let Some(previous) = self.previous {
            previous.residency.end_swap();
        }
    }

    pub(super) fn run(
        &self,
        staged: &mut RestoreStaging<'_>,
        metadata: IndexMetadata,
    ) -> Result<IndexLog> {
        let previous_facts = self.previous.map(|previous| {
            let mut facts = closed_facts(previous);
            facts.saved_bytes = previous.log().map(|log| log.saved_size().bytes);
            facts
        });
        let mut restored_facts = closed_facts(self.restored);
        restored_facts.saved_bytes = Some(SavedSize::of(self.manifest).bytes);
        let mut released = false;
        let mut release = || {
            released = true;
            self.release_files();
        };
        let adopted = self
            .durable
            .adopt_restore(staged, self.manifest, metadata, &mut release);
        let log = match adopted {
            Ok(log) => log,
            Err(error) => {
                if released && let Some(facts) = previous_facts {
                    self.set_aside(facts);
                }
                return Err(error);
            }
        };
        if self.reopens_text()
            && let Err(error) = self
                .durable
                .load_restored_segments(self.restored, self.manifest)
        {
            self.set_aside(previous_facts.unwrap_or(restored_facts));
            return Err(error);
        }
        Ok(log)
    }
}
