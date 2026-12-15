use super::{CopyPosition, HeldTerm, PartitionCopies, WriteRecord};
use crate::error::{NarsilError, Result};
use crate::value::Map;

impl PartitionCopies<'_> {
    pub fn index_uuid(&self, index: &str) -> Result<Option<String>> {
        let state = self.engine.open_index(index)?;
        Ok(state.replicated_copy().map(|copy| copy.uuid.clone()))
    }

    pub fn partition_count(&self, index: &str) -> Result<usize> {
        Ok(self.engine.open_index(index)?.partitions().len())
    }

    pub fn held_partitions(&self, index: &str) -> Result<Option<Vec<u32>>> {
        let state = self.engine.open_index(index)?;
        Ok(state.replicated_copy().and_then(|copy| copy.held()))
    }

    pub fn partitions_with_data(&self, index: &str) -> Result<Vec<u32>> {
        let state = self.engine.open_index(index)?;
        let mut found = Vec::new();
        for (at, partition) in state.partitions().iter().enumerate() {
            let partition_id = at as u32;
            let logged = match state.replicated_copy() {
                Some(copy) if at < copy.partition_count() => {
                    copy.partition(&state.name, partition_id)?.position.seq_no > 0
                }
                _ => false,
            };
            if logged || partition.snapshot().document_count() > 0 {
                found.push(partition_id);
            }
        }
        Ok(found)
    }

    pub fn position(&self, index: &str, partition: u32) -> Result<CopyPosition> {
        let state = self.engine.open_index(index)?;
        let copy = super::copy_of(&state)?;
        Ok(copy.partition(&state.name, partition)?.position)
    }

    pub fn failure(&self, index: &str, partition: u32) -> Result<Option<NarsilError>> {
        let state = self.engine.open_index(index)?;
        let copy = super::copy_of(&state)?;
        Ok(copy.partition(&state.name, partition)?.failure.clone())
    }

    pub fn held_term(&self, index: &str, partition: u32, seq_no: u64) -> Result<HeldTerm> {
        let state = self.engine.open_index(index)?;
        let copy = super::copy_of(&state)?;
        Ok(copy.partition(&state.name, partition)?.held_term(seq_no))
    }

    pub fn write_record(
        &self,
        index: &str,
        partition: u32,
        document_id: &str,
    ) -> Result<Option<WriteRecord>> {
        let state = self.engine.open_index(index)?;
        let copy = super::copy_of(&state)?;
        let held = copy.partition(&state.name, partition)?;
        let partitions = state.partitions();
        let Some(target) = partitions.get(partition as usize) else {
            return Err(super::copy_state::no_such_partition(&state.name, partition));
        };
        held.record_of(document_id, &target.snapshot())
    }

    pub fn document(&self, index: &str, document_id: &str) -> Result<Option<Map>> {
        self.engine.open_index(index)?.full_document(document_id)
    }
}
