use super::PartitionCopies;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NodeMemoryReading {
    pub process_bytes: u64,
    pub process_limit_bytes: u64,
    pub full: bool,
}

pub fn read_process_memory() -> Option<NodeMemoryReading> {
    let latest = crate::engine::memory::read_process_memory()?;
    Some(NodeMemoryReading {
        process_bytes: latest.process_bytes,
        process_limit_bytes: latest.limit_bytes,
        full: false,
    })
}

impl PartitionCopies<'_> {
    pub fn measure_memory(&self) -> Option<NodeMemoryReading> {
        let latest = self.engine.memory.measure_now()?;
        Some(NodeMemoryReading {
            process_bytes: latest.process_bytes,
            process_limit_bytes: latest.limit_bytes,
            full: self.engine.memory.is_full(),
        })
    }

    pub fn reserved_memory_bytes(&self) -> u64 {
        self.engine.memory.reserved_bytes()
    }
}
