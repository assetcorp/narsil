use super::super::scope::QueryScope;
use super::seek::SegmentMatcher;
use crate::engine::index::IndexState;
use crate::error::{ErrorCode, NarsilError, Result};
use crate::index::segment::SegmentEntry;
use crate::pattern::SearchLimits;
use crate::value::Value;

pub(crate) fn require_listing_filter(filters: Option<&Value>) -> Result<()> {
    match filters {
        Some(Value::Null) => Err(NarsilError::new(
            ErrorCode::SEARCH_INVALID_FILTER,
            "Each filter expression must be an object",
        )),
        _ => Ok(()),
    }
}

pub(crate) fn segment_matcher<'a>(
    index: &'a IndexState,
    filters: Option<&Value>,
    limits: &SearchLimits,
) -> Result<Option<Box<SegmentMatcher<'a>>>> {
    let scope = QueryScope::new(index, filters, limits)?;
    if !scope.filters() {
        return Ok(None);
    }
    Ok(Some(Box::new(move |entry: &SegmentEntry| {
        Ok(scope.segment_bits(entry)?.unwrap_or_default())
    })))
}
