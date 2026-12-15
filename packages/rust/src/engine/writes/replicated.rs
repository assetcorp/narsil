use std::sync::Arc;

use super::{
    apply_insert, apply_remove, apply_update, assert_capacity, require_required_fields,
    validate_document,
};
use crate::engine::durable::log::PendingLog;
use crate::engine::index::IndexState;
use crate::error::Result;
use crate::index::partition::Partition;
use crate::value::Map;

pub(crate) fn apply_primary_insert(
    index: &IndexState,
    partitions: &[Arc<Partition>],
    id: &str,
    document: Map,
) -> Result<()> {
    index.vectors.require_dimensions(&document)?;
    assert_capacity(index, partitions, 0)?;
    apply_insert(
        index,
        partitions,
        id,
        document,
        &mut PendingLog::begin(None)?,
    )
}

pub(crate) fn apply_primary_update(
    index: &IndexState,
    partitions: &[Arc<Partition>],
    id: &str,
    document: Map,
) -> Result<()> {
    apply_update(
        index,
        partitions,
        id,
        document,
        &mut PendingLog::begin(None)?,
    )
}

pub(crate) fn apply_primary_remove(
    index: &IndexState,
    partitions: &[Arc<Partition>],
    id: &str,
) -> Result<()> {
    apply_remove(index, partitions, id, &mut PendingLog::begin(None)?)
}

pub(crate) fn check_primary_document(index: &IndexState, document: &Map) -> Result<()> {
    require_required_fields(index, document)
}

pub(crate) fn check_replicated_document(index: &IndexState, document: &Map) -> Result<()> {
    index.vectors.require_dimensions(document)?;
    validate_document(document, &index.schema, index.pattern_value_limit())
}
