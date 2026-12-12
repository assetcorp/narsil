use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use narsil::{ErrorCode, IndependentEntry, MultiResult, MultiSearchMode, Narsil, NarsilError};
use pyo3::prelude::*;
use pyo3::types::PyDict;

use super::search::text_refusal_on;
use super::{EngineHandle, PyNarsil};
use crate::constants::MAX_ACTIVE_MULTI_REQUESTS;
use crate::convert::multi::{ConvertedMulti, multi_request, multi_result};
use crate::errors::{config_invalid, to_py_err};

struct Permit(Arc<EngineHandle>);

impl Drop for Permit {
    fn drop(&mut self) {
        self.0.multi_requests.fetch_sub(1, Ordering::Release);
    }
}

#[pyclass(frozen, module = "narsil._native", name = "_SearchCancellation")]
pub(crate) struct SearchCancellation {
    permit: Mutex<Option<Permit>>,
    cancelled: AtomicBool,
}

#[pymethods]
impl SearchCancellation {
    fn cancel(&self) {
        self.cancelled.store(true, Ordering::Release);
    }
}

fn check_cancelled(cancel: &AtomicBool) -> narsil::Result<()> {
    if cancel.load(Ordering::Acquire) {
        return Err(NarsilError::new(
            ErrorCode::WORKER_BUSY,
            "The caller cancelled the search",
        ));
    }
    Ok(())
}

fn execute(
    engine: &Narsil,
    converted: ConvertedMulti,
    cancel: &AtomicBool,
) -> narsil::Result<MultiResult> {
    let ConvertedMulti { request, refused } = converted;
    let mut failures = Vec::with_capacity(refused.len());
    for refusal in refused {
        check_cancelled(cancel)?;
        let error = match refusal.text_check {
            Some(params) => text_refusal_on(engine, &refusal.index, &params, refusal.error),
            None => refusal.error,
        };
        if request.mode == Some(MultiSearchMode::Merged)
            || matches!(
                error.code(),
                ErrorCode::SEARCH_WORK_CAP_EXCEEDED
                    | ErrorCode::TOO_MANY_REQUESTS
                    | ErrorCode::SEARCH_TOTAL_OVERFLOW
                    | ErrorCode::SEARCH_RESPONSE_TOO_LARGE
            )
        {
            return Err(error);
        }
        failures.push((
            refusal.at,
            IndependentEntry {
                index: refusal.index,
                result: Err(error),
            },
        ));
    }
    let mut answer = if request.searches.is_empty() {
        MultiResult::Independent(Vec::new())
    } else {
        engine.multi_query_with_cancel(&request, cancel)?
    };
    if let MultiResult::Independent(entries) = &mut answer {
        for (at, entry) in failures {
            entries.insert(at, entry);
        }
    }
    Ok(answer)
}

#[pymethods]
impl PyNarsil {
    fn register_vector_space(
        &self,
        py: Python<'_>,
        index: &str,
        field: &str,
        space: &str,
    ) -> PyResult<()> {
        let engine = self.handle.engine()?;
        py.detach(|| engine.register_vector_space(index, field, space))
            .map_err(to_py_err)
    }

    fn _reserve_multi_query(&self) -> PyResult<SearchCancellation> {
        self.handle.engine()?;
        let permit = Permit(Arc::clone(&self.handle));
        if self.handle.multi_requests.fetch_add(1, Ordering::AcqRel) >= MAX_ACTIVE_MULTI_REQUESTS {
            return Err(to_py_err(NarsilError::new(
                ErrorCode::TOO_MANY_REQUESTS,
                "Too many concurrent multi-search requests",
            )));
        }
        Ok(SearchCancellation {
            permit: Mutex::new(Some(permit)),
            cancelled: AtomicBool::new(false),
        })
    }

    fn multi_query<'py>(
        &self,
        py: Python<'py>,
        request: &Bound<'py, PyAny>,
    ) -> PyResult<Bound<'py, PyDict>> {
        self._multi_query(py, request, &self._reserve_multi_query()?)
    }

    fn _multi_query<'py>(
        &self,
        py: Python<'py>,
        request: &Bound<'py, PyAny>,
        cancellation: &SearchCancellation,
    ) -> PyResult<Bound<'py, PyDict>> {
        let _permit = cancellation
            .permit
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take()
            .filter(|permit| Arc::ptr_eq(&permit.0, &self.handle))
            .ok_or_else(|| to_py_err(config_invalid("The search reservation is unavailable")))?;
        let engine = self.handle.engine()?;
        check_cancelled(&cancellation.cancelled).map_err(to_py_err)?;
        let converted = multi_request(request).map_err(to_py_err)?;
        let result = py
            .detach(|| execute(engine, converted, &cancellation.cancelled))
            .map_err(to_py_err)?;
        check_cancelled(&cancellation.cancelled).map_err(to_py_err)?;
        multi_result(py, &result)
    }
}
