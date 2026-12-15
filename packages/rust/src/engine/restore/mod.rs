mod earlier;
mod install;
mod prepare;
mod sink;
mod swap;
pub(crate) mod validate;

use std::io::{self, Read};

use super::callback_scope::dispatching_on_current_thread;
use super::index_lifecycle::enforce_limits;
use super::query_suggestions::restore_hooks::after_install;
use super::query_suggestions::restored_history::RestoredHistory;
use super::sync::notify::announcing_epoch;
use super::{EngineInner, Narsil};
use crate::config::validate_index_name;
use crate::error::{ErrorCode, NarsilError, Result};
use crate::format::archive::read_snapshot_archive;
use earlier::{read_earlier_file, restore_earlier};
use install::{Staging, install};
use sink::StagingSink;
use validate::validate_staged_checkpoint;

const NRSL_MAGIC: &[u8; 4] = b"NRSL";

fn read_head(data: &mut dyn Read) -> Result<Vec<u8>> {
    let mut head = Vec::with_capacity(NRSL_MAGIC.len());
    Read::take(&mut *data, NRSL_MAGIC.len() as u64)
        .read_to_end(&mut head)
        .map_err(|error| {
            NarsilError::new(
                ErrorCode::PERSISTENCE_LOAD_FAILED,
                format!("The snapshot could not be read: {error}"),
            )
        })?;
    Ok(head)
}

fn restore_archive(
    engine: &EngineInner,
    name: &str,
    data: &mut dyn Read,
    staging: &mut Staging<'_>,
) -> Result<Option<RestoredHistory>> {
    let (prepared, manifest, history) = {
        let mut sink = StagingSink::new(engine, name, staging.store());
        read_snapshot_archive(data, &mut sink)?;
        sink.finish()?
    };
    validate_staged_checkpoint(&staging.source(), &manifest)?;
    install(engine, prepared, &manifest, staging)?;
    Ok(history)
}

fn restore_index(engine: &EngineInner, name: &str, data: &mut dyn Read) -> Result<()> {
    let head = read_head(data)?;
    if head.is_empty() {
        return Err(NarsilError::new(
            ErrorCode::DOC_VALIDATION_FAILED,
            "Snapshot data is empty",
        ));
    }
    let mut staging = Staging::begin(engine, name)?;
    let outcome = if head.as_slice() == NRSL_MAGIC {
        read_earlier_file(head, data)
            .and_then(|bytes| restore_earlier(engine, name, &bytes, &mut staging))
            .map(|()| None)
    } else {
        let mut whole = io::Cursor::new(head).chain(data);
        restore_archive(engine, name, &mut whole, &mut staging)
    };
    staging.discard();
    after_install(engine, name, outcome?);
    Ok(())
}

impl Narsil {
    pub fn restore(&self, index: &str, data: &mut dyn Read) -> Result<()> {
        let engine = &*self.inner;
        engine.guard_shutdown()?;
        validate_index_name(index)?;
        if engine
            .durable
            .as_ref()
            .is_some_and(|store| store.holds_directory())
            && engine
                .open_index_named(index)
                .is_some_and(|state| dispatching_on_current_thread(&*state))
        {
            return Err(NarsilError::new(
                ErrorCode::CONFIG_INVALID,
                format!(
                    "The callback must finish reading index \"{index}\" before it can restore that index"
                ),
            ));
        }
        let restored = announcing_epoch(engine, index, || {
            engine
                .names
                .take(index)
                .and_then(|_name| restore_index(engine, index, data))
                .or_else(|error| engine.guard_shutdown().and(Err(error)))
        });
        if restored.is_ok() {
            enforce_limits(engine, Some(index));
        }
        engine.events.wrote(index);
        restored
    }
}
