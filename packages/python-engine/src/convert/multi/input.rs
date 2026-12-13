use narsil::{ErrorCode, NarsilError, Result};
use pyo3::prelude::*;
use pyo3::types::{
    PyByteArray, PyBytes, PyDict, PyFloat, PyFrozenSet, PyInt, PyList, PyMapping, PySequence,
    PySet, PyString, PyTuple,
};

use crate::constants::{MAX_MULTI_DEPTH, MAX_MULTI_REQUEST_BYTES, MAX_MULTI_RESPONSE_BYTES};
use crate::convert::fields::Fields;
use crate::convert::query::QUERY_KEYS_REFUSING_NONE;
use crate::errors::config_invalid;

#[derive(Clone, Copy)]
pub(super) enum Section {
    Query,
    MergedQuery,
    Merge,
    Vector,
    VectorValue,
    Filter,
    Projection,
    Rerank,
    Bm25,
    PerField,
    Pair,
    Data,
}

impl Section {
    fn child(self, key: &str) -> Self {
        match (self, key) {
            (Self::Query | Self::MergedQuery, "vector") => Self::Vector,
            (Self::Vector, "value") => Self::VectorValue,
            (Self::Query | Self::MergedQuery, "filters") | (Self::Filter, _) => Self::Filter,
            (Self::Query | Self::MergedQuery, "document") => Self::Projection,
            (Self::Query | Self::Merge, "rerank") => Self::Rerank,
            (Self::Query | Self::MergedQuery, "bm25") => Self::Bm25,
            (Self::Bm25, "fields") => Self::PerField,
            (Self::PerField, _) => Self::Pair,
            _ => Self::Data,
        }
    }

    fn optional(self, key: &str) -> bool {
        match self {
            Self::Query | Self::MergedQuery => QUERY_KEYS_REFUSING_NONE
                .iter()
                .any(|(name, _)| *name == key),
            Self::Vector => matches!(key, "value" | "text" | "efSearch" | "oversample"),
            Self::Projection => matches!(key, "include" | "exclude" | "vectors"),
            Self::Rerank => matches!(key, "query" | "window"),
            Self::Bm25 => matches!(key, "fields" | "k1" | "b"),
            Self::Pair => matches!(key, "k1" | "b"),
            Self::Merge => key == "rerank",
            _ => false,
        }
    }
}

fn unreadable(error: PyErr) -> NarsilError {
    config_invalid(format!("Cannot read the multi-search request: {error}"))
}

pub(super) struct Budget {
    remaining: usize,
    code: ErrorCode,
}

impl Budget {
    pub(super) fn input() -> Self {
        Self {
            remaining: MAX_MULTI_REQUEST_BYTES,
            code: ErrorCode::SEARCH_WORK_CAP_EXCEEDED,
        }
    }

    pub(super) fn response() -> Self {
        Self {
            remaining: MAX_MULTI_RESPONSE_BYTES,
            code: ErrorCode::SEARCH_RESPONSE_TOO_LARGE,
        }
    }

    fn exceeded(&self) -> NarsilError {
        NarsilError::new(
            self.code,
            "The multi-search exceeds the byte or nesting limit",
        )
    }

    pub(super) fn charge(&mut self, bytes: usize) -> Result<()> {
        self.remaining = self
            .remaining
            .checked_sub(bytes)
            .ok_or_else(|| self.exceeded())?;
        Ok(())
    }

    fn scalar(&mut self, value: &Bound<'_, PyAny>) -> Result<()> {
        if let Ok(text) = value.cast::<PyString>() {
            if text.len().is_ok_and(|length| length > self.remaining) {
                return Err(self.exceeded());
            }
            let Ok(text) = text.to_str() else {
                return self.charge(4);
            };
            self.charge(text.len() + 2)?;
            for byte in text.bytes() {
                match byte {
                    b'"' | b'\\' | 8 | 9 | 10 | 12 | 13 => self.charge(1)?,
                    0..=31 => self.charge(5)?,
                    _ => {}
                }
            }
            Ok(())
        } else if let Ok(bytes) = value.cast::<PyBytes>() {
            self.charge(bytes.as_bytes().len())
        } else if let Ok(bytes) = value.cast::<PyByteArray>() {
            self.charge(bytes.len())
        } else if value.is_instance_of::<PyInt>() || value.is_instance_of::<PyFloat>() {
            self.charge(8)
        } else {
            self.charge(4)
        }
    }

    pub(super) fn envelope<'py>(
        &mut self,
        value: &Bound<'py, PyAny>,
        label: &str,
        nested: &[&str],
    ) -> Result<Fields<'py>> {
        if value.cast::<PyMapping>().is_err() {
            return Err(config_invalid(format!("{label} must be a dict")));
        }
        self.charge(2)?;
        let dict = PyDict::new(value.py());
        for key in value.try_iter().map_err(unreadable)? {
            let key = key.map_err(unreadable)?;
            self.scalar(&key)?;
            self.charge(2)?;
            let name = key
                .cast::<PyString>()
                .ok()
                .and_then(|key| key.to_str().ok())
                .ok_or_else(|| config_invalid(format!("{label} requires string keys")))?;
            let item = value.get_item(&key).map_err(unreadable)?;
            if !nested.contains(&name) || item.is_none() {
                self.scalar(&item)?;
            }
            dict.set_item(name, item).map_err(unreadable)?;
        }
        Fields::of(&dict, label)
    }

    pub(super) fn snapshot<'py>(
        &mut self,
        value: &Bound<'py, PyAny>,
        section: Section,
        depth: usize,
    ) -> Result<Bound<'py, PyAny>> {
        if depth > MAX_MULTI_DEPTH {
            return Err(self.exceeded());
        }
        let py = value.py();
        if value.is_none()
            || value.is_instance_of::<PyString>()
            || value.is_instance_of::<PyBytes>()
            || value.is_instance_of::<PyByteArray>()
            || value.is_instance_of::<PyInt>()
            || value.is_instance_of::<PyFloat>()
        {
            self.scalar(value)?;
            return Ok(value.clone());
        }
        if value.cast::<PyMapping>().is_ok() {
            self.charge(2)?;
            let dict = PyDict::new(py);
            for key in value.try_iter().map_err(unreadable)? {
                let key = key.map_err(unreadable)?;
                self.scalar(&key)?;
                self.charge(2)?;
                let item = value.get_item(&key).map_err(unreadable)?;
                let name = key
                    .cast::<PyString>()
                    .ok()
                    .and_then(|key| key.to_str().ok())
                    .unwrap_or("");
                if matches!(section, Section::MergedQuery) && super::MERGE_FIELDS.contains(&name) {
                    return Err(config_invalid(format!("{name} belongs in merge")));
                }
                if item.is_none() && section.optional(name) {
                    self.scalar(&item)?;
                    continue;
                }
                let item = self.snapshot(&item, section.child(name), depth + 1)?;
                dict.set_item(key, item).map_err(unreadable)?;
            }
            return Ok(dict.into_any());
        }
        if matches!(section, Section::VectorValue)
            && (value.is_instance_of::<PySet>() || value.is_instance_of::<PyFrozenSet>())
        {
            return Ok(value.clone());
        }
        if matches!(section, Section::VectorValue | Section::Filter)
            && !value.is_instance_of::<PyList>()
            && !value.is_instance_of::<PyTuple>()
            && value.hasattr("tolist").unwrap_or(false)
        {
            if value.len().is_ok_and(|length| length > self.remaining)
                || value
                    .getattr("size")
                    .and_then(|size| size.extract::<usize>())
                    .is_ok_and(|size| size > self.remaining)
            {
                return Err(self.exceeded());
            }
            let listed = value.call_method0("tolist").map_err(|error| {
                let code = if matches!(section, Section::Filter) {
                    ErrorCode::SEARCH_INVALID_FILTER
                } else {
                    ErrorCode::DOC_VALIDATION_FAILED
                };
                NarsilError::new(code, error.to_string())
            })?;
            return self.snapshot(&listed, section, depth + 1);
        }
        if matches!(section, Section::Filter) && value.cast::<PySequence>().is_err() {
            self.scalar(value)?;
            return Ok(value.clone());
        }
        if let Ok(items) = value.try_iter() {
            self.charge(2)?;
            let list = PyList::empty(py);
            let child = section.child("");
            for item in items {
                self.charge(1)?;
                list.append(self.snapshot(&item.map_err(unreadable)?, child, depth + 1)?)
                    .map_err(unreadable)?;
            }
            return Ok(list.into_any());
        }
        self.scalar(value)?;
        Ok(value.clone())
    }

    pub(super) fn check_response(&mut self, value: &Bound<'_, PyAny>, depth: usize) -> Result<()> {
        if depth > MAX_MULTI_DEPTH {
            return Err(self.exceeded());
        }
        if let Ok(dict) = value.cast::<PyDict>() {
            self.charge(2)?;
            for (key, item) in dict.iter() {
                self.scalar(&key)?;
                self.charge(2)?;
                self.check_response(&item, depth + 1)?;
            }
            Ok(())
        } else if let Ok(list) = value.cast::<PyList>() {
            self.charge(2)?;
            for item in list.iter() {
                self.charge(1)?;
                self.check_response(&item, depth + 1)?;
            }
            Ok(())
        } else {
            self.scalar(value)
        }
    }
}
