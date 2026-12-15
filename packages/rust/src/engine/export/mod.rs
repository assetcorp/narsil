mod import;
pub(crate) mod write;

use std::io::{Read, Write};

use super::Narsil;
use super::durable::archive::{archive_checkpoint, current_metadata, index_configuration};
use crate::error::Result;
pub use import::{DocumentImportResult, ImportRefusal};

impl Narsil {
    pub fn export_documents(&self, index: &str, out: &mut dyn Write) -> Result<()> {
        let state = self.inner.open_index(index)?;
        let configuration = index_configuration(&state, &current_metadata(&state))?;
        let checkpoint = archive_checkpoint(&state)?;
        write::write_document_export(&configuration, &checkpoint, out)
    }

    pub fn import_documents(
        &self,
        index: &str,
        data: &mut dyn Read,
    ) -> Result<DocumentImportResult> {
        self.inner.guard_shutdown()?;
        let imported = import::import_document_export(self, index, data);
        self.inner.events.wrote(index);
        imported
    }
}
