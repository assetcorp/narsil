use std::borrow::Cow;

use super::work::MeteredWork;
use crate::engine::index::IndexState;
use crate::error::Result;
use crate::filters::CompiledFilter;
use crate::filters::source::is_empty_bits;
use crate::index::partition::PartitionSnapshot;
use crate::index::segment::SegmentEntry;
use crate::pattern::{SearchLimits, SearchStop, WorkMeter};
use crate::value::Value;

pub(crate) struct QueryScope {
    filter: Option<CompiledFilter>,
    meter: WorkMeter,
    shared: Option<std::sync::Arc<WorkMeter>>,
    confined: bool,
    pub(crate) common: Option<std::sync::Arc<std::collections::BTreeMap<String, String>>>,
}

pub(crate) struct PartitionFilter {
    pub(crate) segments: Vec<Vec<u32>>,
}

impl PartitionFilter {
    pub(crate) fn accepts_nothing(&self) -> bool {
        self.segments.iter().all(|bits| is_empty_bits(bits))
    }
}

fn for_each_ordinal(bits: &[u32], mut visit: impl FnMut(u32) -> Result<()>) -> Result<()> {
    for (word_at, &word) in bits.iter().enumerate() {
        let mut word = word;
        while word != 0 {
            visit(word_at as u32 * 32 + word.trailing_zeros())?;
            word &= word - 1;
        }
    }
    Ok(())
}

impl QueryScope {
    pub(crate) fn new(
        index: &IndexState,
        filters: Option<&Value>,
        limits: &SearchLimits,
    ) -> Result<QueryScope> {
        let filter = match filters {
            None | Some(Value::Null) => None,
            Some(filters) => Some(CompiledFilter::new(filters, &index.schema)?),
        };
        Ok(QueryScope {
            filter,
            meter: WorkMeter::within(limits),
            shared: None,
            confined: false,
            common: None,
        })
    }

    pub(crate) fn sharing(mut self, meter: std::sync::Arc<WorkMeter>) -> Self {
        self.shared = Some(meter);
        self
    }

    pub(crate) fn common_fields(
        mut self,
        fields: &std::collections::BTreeMap<String, String>,
    ) -> Self {
        if !fields.is_empty() {
            self.common = Some(std::sync::Arc::new(
                fields
                    .iter()
                    .map(|(common, path)| (path.clone(), common.clone()))
                    .collect(),
            ));
        }
        self
    }

    fn meter(&self) -> &WorkMeter {
        self.shared.as_deref().unwrap_or(&self.meter)
    }

    pub(crate) fn confined_to_partitions(mut self, confined: bool) -> QueryScope {
        self.confined = confined;
        self
    }

    pub(crate) fn lists_matches(&self) -> bool {
        self.filter.is_some() || self.confined
    }

    pub(crate) fn stop(&self) -> &SearchStop {
        self.meter().stop()
    }

    pub(crate) fn filters(&self) -> bool {
        self.filter.is_some()
    }

    pub(crate) fn phrase_work(&self) -> MeteredWork<'_> {
        MeteredWork::new(self.meter())
    }

    pub(crate) fn segment_bits(&self, entry: &SegmentEntry) -> Result<Option<Vec<u32>>> {
        match &self.filter {
            None => Ok(None),
            Some(filter) => filter.evaluate_segment(entry, self.meter()).map(Some),
        }
    }

    pub(crate) fn partition_filter(
        &self,
        snapshot: &PartitionSnapshot,
    ) -> Result<Option<PartitionFilter>> {
        if self.filter.is_none() {
            return Ok(None);
        }
        let mut segments = Vec::with_capacity(snapshot.segments.len());
        for entry in &snapshot.segments {
            segments.push(self.segment_bits(entry)?.unwrap_or_default());
        }
        Ok(Some(PartitionFilter { segments }))
    }

    pub(crate) fn matched_ids<'s>(
        &self,
        snapshots: &'s [std::sync::Arc<PartitionSnapshot>],
    ) -> Result<Option<Vec<Cow<'s, str>>>> {
        if !self.lists_matches() {
            return Ok(None);
        }
        let mut ids = Vec::new();
        for snapshot in snapshots {
            for entry in &snapshot.segments {
                let Some(bits) = self.segment_bits(entry)? else {
                    for ordinal in entry.live_ordinals() {
                        ids.push(entry.id_of(ordinal)?);
                    }
                    continue;
                };
                for_each_ordinal(&bits, |ordinal| {
                    if !entry.is_removed(ordinal) {
                        ids.push(entry.id_of(ordinal)?);
                    }
                    Ok(())
                })?;
            }
        }
        Ok(Some(ids))
    }
}
