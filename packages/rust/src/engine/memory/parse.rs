use super::ProcessMemory;
use super::constants::READ_PARSE_BLOCK_FRACTION;
use super::guard::MemoryGuard;
use crate::engine::Narsil;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ParseKind {
    Write,
    Read,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ParseShortfall {
    pub exceeds_limit: bool,
    pub parse_bytes: u64,
    pub process_bytes: u64,
    pub reserved_bytes: u64,
    pub block_bytes: u64,
    pub released_pages: bool,
}

fn line_of(guard: &MemoryGuard, kind: ParseKind) -> f64 {
    match kind {
        ParseKind::Write => guard.fractions.block,
        ParseKind::Read => guard.fractions.block.max(READ_PARSE_BLOCK_FRACTION),
    }
}

fn fits(guard: &MemoryGuard, figures: &ProcessMemory, line: f64, bytes: u64) -> bool {
    let room = line * figures.limit_bytes as f64
        - figures.process_bytes as f64
        - guard.reserved_bytes() as f64;
    bytes as f64 <= room
}

fn shortfall(
    guard: &MemoryGuard,
    figures: &ProcessMemory,
    line: f64,
    parse_bytes: u64,
    exceeds_limit: bool,
    released_pages: bool,
) -> ParseShortfall {
    ParseShortfall {
        exceeds_limit,
        parse_bytes,
        process_bytes: figures.process_bytes,
        reserved_bytes: guard.reserved_bytes(),
        block_bytes: (line * figures.limit_bytes as f64).floor() as u64,
        released_pages,
    }
}

impl Narsil {
    pub fn admit_parse(
        &self,
        worst_bytes: u64,
        scanned_bytes: impl FnOnce() -> u64,
        kind: ParseKind,
    ) -> std::result::Result<(), ParseShortfall> {
        let guard = &self.inner.memory;
        let line = line_of(guard, kind);
        let Some(recent) = guard.write_figures() else {
            return Ok(());
        };
        if fits(guard, &recent, line, worst_bytes) {
            guard.admit(worst_bytes);
            return Ok(());
        }
        let parse_bytes = scanned_bytes().min(worst_bytes);
        if parse_bytes as f64 > line * recent.limit_bytes as f64 {
            return Err(shortfall(guard, &recent, line, parse_bytes, true, false));
        }
        if fits(guard, &recent, line, parse_bytes) {
            guard.admit(parse_bytes);
            return Ok(());
        }
        let measured = guard.measure_now().unwrap_or(recent);
        if fits(guard, &measured, line, parse_bytes) {
            guard.admit(parse_bytes);
            return Ok(());
        }
        let releases = guard.releases();
        let settled = guard.measure_after_release().unwrap_or(measured);
        let released_pages = guard.releases() != releases;
        if fits(guard, &settled, line, parse_bytes) {
            guard.admit(parse_bytes);
            return Ok(());
        }
        if released_pages && kind == ParseKind::Write {
            guard.refused_after_release(&settled);
        }
        Err(shortfall(
            guard,
            &settled,
            line,
            parse_bytes,
            false,
            released_pages,
        ))
    }
}
