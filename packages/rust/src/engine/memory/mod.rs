mod bound;
mod budget;
pub(crate) mod constants;
mod guard;
#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
mod parse;
mod projection;
mod removal_copies;
#[cfg(windows)]
mod windows;

pub(crate) use budget::{
    require_analysis_rebuild_memory, require_reload_memory, require_restore_memory,
};
pub(crate) use guard::MemoryGuard;
pub use parse::{ParseKind, ParseShortfall};
pub(crate) use projection::{ProjectedGroup, WriteProjection, refused_after, reserve_for_document};

#[cfg(target_os = "linux")]
use linux as platform;
#[cfg(target_os = "macos")]
use macos as platform;
#[cfg(windows)]
use windows as platform;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct ProcessMemory {
    pub(crate) process_bytes: u64,
    pub(crate) limit_bytes: u64,
}

impl ProcessMemory {
    fn fraction(&self) -> f64 {
        self.process_bytes as f64 / self.limit_bytes as f64
    }
}

#[cfg(any(target_os = "linux", target_os = "macos", windows))]
pub(crate) fn read_process_memory() -> Option<ProcessMemory> {
    let process_bytes = platform::process_bytes()?;
    let limit_bytes = platform::limit_bytes(process_bytes).filter(|bytes| *bytes > 0)?;
    Some(ProcessMemory {
        process_bytes,
        limit_bytes,
    })
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
pub(crate) fn read_process_memory() -> Option<ProcessMemory> {
    None
}

#[cfg(any(target_os = "linux", target_os = "macos", windows))]
pub(crate) fn read_resident_bytes() -> Option<u64> {
    platform::resident_bytes()
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
pub(crate) fn read_resident_bytes() -> Option<u64> {
    None
}

#[cfg(any(target_os = "linux", target_os = "macos", windows))]
pub(crate) fn release_free_pages() -> bool {
    platform::release_free_pages()
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
pub(crate) fn release_free_pages() -> bool {
    false
}
