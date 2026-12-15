use std::ops::Range;

use super::checkpoint_segments::{
    SavedSegment, SegmentWriter, joined_tombstones, live_ids_held_earlier,
};
use super::constants::{
    COMPACTION_LARGEST_MERGED_DOCUMENT_COUNT, MERGED_SEGMENT_GROWTH_PERCENT,
    MERGED_SEGMENT_TARGET_BYTES, SEGMENT_FILE_FRAMING_SLACK_BYTES,
};
use crate::engine::index::IndexState;
use crate::error::Result;
use crate::format::envelope::MAX_FILE_BYTES;
use crate::format::manifest::SegmentRef;
use crate::index::partition::Partition;
use crate::index::segment::SegmentEntry;
use std::sync::Arc;

pub(super) struct Listed<'s> {
    pub(super) reference: SegmentRef,
    pub(super) source: Option<&'s SegmentEntry>,
}

pub(super) struct WindowMerge {
    pub(super) replaced: Vec<u64>,
    pub(super) saved: Option<SavedSegment>,
}

fn window_fits(refs: &[Listed<'_>], paged: bool) -> bool {
    let mut documents: u64 = 0;
    let mut bytes = SEGMENT_FILE_FRAMING_SLACK_BYTES;
    for listed in refs {
        documents = documents.saturating_add(u64::from(listed.reference.document_count));
        bytes = bytes.saturating_add(listed.reference.file.bytes);
    }
    if paged {
        return bytes.saturating_mul(MERGED_SEGMENT_GROWTH_PERCENT)
            <= MERGED_SEGMENT_TARGET_BYTES.saturating_mul(100);
    }
    documents <= COMPACTION_LARGEST_MERGED_DOCUMENT_COUNT && bytes <= MAX_FILE_BYTES
}

#[derive(Clone, Copy)]
struct WindowBalance {
    skew: f64,
    bytes: u64,
}

impl WindowBalance {
    fn of(refs: &[Listed<'_>]) -> WindowBalance {
        let (largest, bytes) = refs.iter().fold((0u64, 0u64), |(largest, bytes), listed| {
            let file = listed.reference.file.bytes;
            (largest.max(file), bytes.saturating_add(file))
        });
        if bytes == 0 {
            return WindowBalance { skew: 1.0, bytes };
        }
        WindowBalance {
            skew: largest as f64 / bytes as f64,
            bytes,
        }
    }

    fn before(&self, other: &WindowBalance) -> bool {
        if self.skew != other.skew {
            return self.skew < other.skew;
        }
        self.bytes < other.bytes
    }
}

fn most_balanced_fitting_window(
    listed: &[Listed<'_>],
    length: usize,
    paged: bool,
) -> Option<Range<usize>> {
    let mut best: Option<(Range<usize>, WindowBalance)> = None;
    for start in 0..=listed.len().saturating_sub(length) {
        let window = start..start + length;
        let Some(refs) = listed.get(window.clone()) else {
            continue;
        };
        if !window_fits(refs, paged) {
            continue;
        }
        let balance = WindowBalance::of(refs);
        if best
            .as_ref()
            .is_none_or(|(_, chosen)| balance.before(chosen))
        {
            best = Some((window, balance));
        }
    }
    best.map(|(window, _)| window)
}

pub(super) fn choose_window(
    listed: &[Listed<'_>],
    threshold: usize,
    paged: bool,
) -> Option<Range<usize>> {
    if listed.len() <= threshold || listed.len() < 2 {
        return None;
    }
    let wanted = (listed.len() - threshold + 1).min(listed.len());
    (2..=wanted)
        .rev()
        .find_map(|length| most_balanced_fitting_window(listed, length, paged))
}

pub(super) fn removed_ids(
    index: &IndexState,
    partitions: &[Arc<Partition>],
    earlier: &[&SegmentEntry],
) -> Result<Vec<String>> {
    let mut removed = Vec::new();
    for entry in earlier {
        for ordinal in (0..entry.capacity()).filter(|&ordinal| entry.is_removed(ordinal)) {
            let id = entry.id_of(ordinal)?;
            if index.locate(partitions, &id)?.is_none() {
                removed.push(id.into_owned());
            }
        }
    }
    Ok(removed)
}

pub(super) fn merge_window(
    segments: &mut SegmentWriter<'_, '_>,
    index: &IndexState,
    partitions: &[Arc<Partition>],
    listed: &mut Vec<Listed<'_>>,
    window: Range<usize>,
    id: u64,
) -> Result<WindowMerge> {
    let earlier: Vec<&SegmentEntry> = listed
        .get(..window.start)
        .unwrap_or_default()
        .iter()
        .filter_map(|listed| listed.source)
        .collect();
    let merged_inputs: Vec<SegmentEntry> = listed
        .get(window.clone())
        .unwrap_or_default()
        .iter()
        .filter_map(|listed| listed.source.cloned())
        .collect();
    let replaced = listed
        .get(window.clone())
        .unwrap_or_default()
        .iter()
        .map(|listed| listed.reference.id)
        .collect();
    let removed = if window.start == 0 {
        Vec::new()
    } else {
        removed_ids(index, partitions, &earlier)?
    };
    let held = if segments.pages_text {
        live_ids_held_earlier(&earlier, &merged_inputs)?
    } else {
        Vec::new()
    };
    let tombstones = joined_tombstones(held, removed);
    let holds_no_document = merged_inputs
        .iter()
        .all(|entry| entry.live_ordinals().next().is_none());
    if holds_no_document && tombstones.is_empty() {
        listed.drain(window);
        return Ok(WindowMerge {
            replaced,
            saved: None,
        });
    }
    let (reference, saved) = segments.write_merge(id, &merged_inputs, &index.schema, tombstones)?;
    listed.splice(
        window,
        std::iter::once(Listed {
            reference,
            source: None,
        }),
    );
    Ok(WindowMerge {
        replaced,
        saved: Some(saved),
    })
}
