use std::io::Write;

use super::Narsil;
use super::durable::archive::{archive_checkpoint, current_metadata, encoded_configuration};
use super::durable::constants::MAX_SNAPSHOT_ANALYSIS_ATTEMPTS;
use super::query_suggestions::archive_history::HistoryEntries;
use crate::error::{ErrorCode, NarsilError, Result};
use crate::format::archive::{ArchiveSource, write_snapshot_archive};
use crate::value::Value;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SnapshotOptions {
    pub query_history: bool,
}

impl Narsil {
    pub fn snapshot(&self, index: &str, out: &mut dyn Write) -> Result<()> {
        self.snapshot_with(index, out, &SnapshotOptions::default())
    }

    pub fn snapshot_with(
        &self,
        index: &str,
        out: &mut dyn Write,
        options: &SnapshotOptions,
    ) -> Result<()> {
        let state = self.inner.open_index(index)?;
        for _ in 0..MAX_SNAPSHOT_ANALYSIS_ATTEMPTS {
            let checkpoint = archive_checkpoint(&state)?;
            let metadata = current_metadata(&state);
            if checkpoint.manifest.analysis_generation.unwrap_or(0)
                != metadata.analysis_generation.unwrap_or(0)
            {
                continue;
            }
            let config = encoded_configuration(&state, &metadata)?;
            let entries = match options.query_history {
                true => Some(HistoryEntries::of(&self.inner, &state.name)?),
                false => None,
            };
            let history = || match &entries {
                Some(entries) => entries.next_entry(),
                None => Ok(None),
            };
            let source = ArchiveSource {
                config: &config,
                manifest_bytes: &checkpoint.manifest_bytes,
                manifest: &checkpoint.manifest,
                source_index_name: &state.name,
                history: &history,
            };
            if let Some(durable) = &self.inner.durable {
                durable.request_pass();
            }
            let mut copy = |file: &_, sink: &mut dyn Write| checkpoint.copy_file(file, sink);
            write_snapshot_archive(out, &source, &mut copy)?;
            return out.flush().map_err(|error| {
                NarsilError::new(
                    ErrorCode::PERSISTENCE_SAVE_FAILED,
                    format!("The snapshot archive could not be written: {error}"),
                )
            });
        }
        Err(NarsilError::new(
            ErrorCode::ANALYSIS_CHANGE_NOT_READY,
            format!(
                "The analysis of index \"{}\" changed while the engine wrote its snapshot, so try the snapshot again once the change has a durable checkpoint",
                state.name
            ),
        )
        .with_details([("indexName", Value::from(state.name.as_str()))]))
    }
}
