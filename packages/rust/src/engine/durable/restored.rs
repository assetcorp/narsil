use super::Durable;
use super::backing::Backing;
use super::load::load_partitions;
use super::log::IndexLog;
use super::saved_size::SavedSize;
use crate::durability::restore::RestoreStaging;
use crate::engine::index::IndexState;
use crate::error::Result;
use crate::format::manifest::SegmentManifest;
use crate::format::metadata::IndexMetadata;

impl Durable {
    pub(crate) fn begin_restore(&self, index_name: &str) -> Result<RestoreStaging<'_>> {
        match &self.backing {
            Backing::Log(store) => store.begin_restore(index_name),
            Backing::Snapshot(store) => store.begin_restore(index_name),
        }
    }

    pub(crate) fn adopt_restore(
        &self,
        staging: &mut RestoreStaging<'_>,
        manifest: &SegmentManifest,
        metadata: IndexMetadata,
        release_files: &mut dyn FnMut(),
    ) -> Result<IndexLog> {
        let log = IndexLog::new(self.backing.clone(), metadata, self.limits);
        log.record_saved(SavedSize::of(manifest));
        let checkpoint = &manifest.checkpoint;
        match &self.backing {
            Backing::Log(store) => store.adopt_restore(staging, checkpoint, release_files)?,
            Backing::Snapshot(store) => {
                store.adopt_restore(staging)?;
                let reached: Vec<(u32, u64)> = checkpoint
                    .iter()
                    .map(|entry| (entry.partition_id, entry.last_seq_no))
                    .collect();
                log.resume_after(&reached);
            }
        }
        Ok(log)
    }

    pub(crate) fn load_restored_segments(
        &self,
        index: &IndexState,
        manifest: &SegmentManifest,
    ) -> Result<()> {
        load_partitions(&self.backing, index, manifest).map_err(|error| match &self.backing {
            Backing::Log(store) => store.inner.mark_fatal(error),
            Backing::Snapshot(_) => error,
        })
    }
}
