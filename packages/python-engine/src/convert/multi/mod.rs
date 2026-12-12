mod input;

use std::collections::BTreeMap;

use narsil::{
    ErrorCode, IndependentEntry, IndexedPin, MAX_SEARCHES, MergeOptions, MultiQuery, MultiResult,
    MultiSearchMode, NarsilError, Pin, QueryParams, Ranking, Result, SearchTarget,
    validate_index_name,
};
use pyo3::prelude::*;
use pyo3::types::{PyDict, PyList, PyMapping, PyTuple};

use super::fields::{Fields, items_of, string_of};
use super::query::{converted_query, pin, query_params};
use super::results::{merged_result, query_result};
use super::value::map_to_py;
use crate::errors::{PyNarsilError, config_invalid, recoded, to_py_err};
use input::{Budget, Section};

const MODES: [(&str, MultiSearchMode); 2] = [
    ("independent", MultiSearchMode::Independent),
    ("merged", MultiSearchMode::Merged),
];
const RANKINGS: [(&str, Ranking); 2] = [("rank", Ranking::Rank), ("score", Ranking::Score)];
const MERGE_FIELDS: [&str; 10] = [
    "sort",
    "facets",
    "group",
    "hybrid",
    "rerank",
    "includeScores",
    "limit",
    "offset",
    "searchAfter",
    "pinned",
];

pub(crate) struct Refusal {
    pub(crate) at: usize,
    pub(crate) index: String,
    pub(crate) error: NarsilError,
    pub(crate) text_check: Option<QueryParams>,
}

pub(crate) struct ConvertedMulti {
    pub(crate) request: MultiQuery,
    pub(crate) refused: Vec<Refusal>,
}

fn indexed_pins(value: &Bound<'_, PyAny>) -> Result<Vec<IndexedPin>> {
    let mut parsed = Vec::new();
    for (at, item) in items_of(value, "merge.pinned")?.iter().enumerate() {
        let mut fields = Fields::of(item, &format!("merge.pinned[{at}]"))?;
        let index = fields.required_string("index")?;
        let Pin { doc_id, position } = pin(fields)?;
        parsed.push(IndexedPin {
            index,
            doc_id,
            position,
        });
    }
    Ok(parsed)
}

fn merge_options(value: &Bound<'_, PyAny>, budget: &mut Budget) -> Result<MergeOptions> {
    let snapshot = budget.snapshot(value, Section::Merge, 1)?;
    let mut fields = Fields::of(&snapshot, "merge")?;
    let ranking = fields.choice("ranking", &RANKINGS)?;
    let k = fields.whole_u32("k")?;
    let pinned = fields
        .get("pinned")?
        .as_ref()
        .map(indexed_pins)
        .transpose()?;
    let common = PyDict::new(value.py());
    for key in MERGE_FIELDS {
        if key != "pinned"
            && let Some(item) = fields.get(key)?
        {
            common
                .set_item(key, item)
                .map_err(|error| config_invalid(error.to_string()))?;
        }
    }
    fields.finish()?;
    let params = query_params(&common, "merge")?;
    Ok(MergeOptions {
        ranking,
        k,
        sort: params.sort,
        facets: params.facets,
        group: params.group,
        hybrid: params.hybrid,
        rerank: params.rerank,
        include_scores: params.include_scores,
        limit: params.limit,
        offset: params.offset,
        search_after: params.search_after,
        pinned,
    })
}

fn field_map(value: &Bound<'_, PyAny>, budget: &mut Budget) -> Result<BTreeMap<String, String>> {
    let snapshot = budget.snapshot(value, Section::Data, 3)?;
    let fields = Fields::of(&snapshot, "fieldMap")?;
    let invalid = recoded(ErrorCode::SEARCH_INVALID_FIELD);
    let mut paths = BTreeMap::new();
    for (key, path) in fields.entries() {
        let common = string_of(&key, "fieldMap key").map_err(&invalid)?;
        let local = string_of(&path, "fieldMap value").map_err(&invalid)?;
        paths.insert(common, local);
    }
    Ok(paths)
}

fn target(
    value: &Bound<'_, PyAny>,
    at: usize,
    converted: &mut ConvertedMulti,
    budget: &mut Budget,
) -> Result<()> {
    let merged = converted.request.mode == Some(MultiSearchMode::Merged);
    let label = format!("searches[{at}]");
    let mut fields = budget.envelope(value, &label, &["query", "fieldMap"])?;
    let index = fields.required_string("index")?;
    validate_index_name(&index)?;
    let query = fields
        .get("query")?
        .filter(|value| value.cast::<PyMapping>().is_ok())
        .ok_or_else(|| config_invalid(format!("{label}.query must be a dict")))?;
    let mapping = fields.get("fieldMap")?;
    let weight = fields.number("weight")?;
    fields.finish()?;
    if !merged && (mapping.is_some() || weight.is_some()) {
        return Err(config_invalid(
            "Only merged searches accept fieldMap and weight",
        ));
    }
    let field_map = mapping
        .as_ref()
        .map(|value| field_map(value, budget))
        .transpose()?;
    let section = if merged {
        Section::MergedQuery
    } else {
        Section::Query
    };
    let parsed = budget
        .snapshot(&query, section, 3)
        .and_then(|value| converted_query(&value, "params"));
    let (error, text_check) = match parsed {
        Ok(item) => match item.text_refusal {
            None => {
                converted.request.searches.push(SearchTarget {
                    index,
                    query: item.params,
                    field_map,
                    weight,
                });
                return Ok(());
            }
            Some(error) => (error, Some(item.params)),
        },
        Err(error) if merged || error.code() == ErrorCode::SEARCH_WORK_CAP_EXCEEDED => {
            return Err(error);
        }
        Err(error) => (error, None),
    };
    converted.refused.push(Refusal {
        at,
        index,
        error,
        text_check,
    });
    Ok(())
}

pub(crate) fn multi_request(value: &Bound<'_, PyAny>) -> Result<ConvertedMulti> {
    let mut budget = Budget::input();
    let mut fields = budget.envelope(value, "request", &["searches", "merge"])?;
    let mode = fields.choice("mode", &MODES)?;
    let searches = fields
        .get("searches")?
        .ok_or_else(|| config_invalid("request.searches is required"))?;
    let count = if let Ok(list) = searches.cast::<PyList>() {
        list.len()
    } else if let Ok(tuple) = searches.cast::<PyTuple>() {
        tuple.len()
    } else {
        return Err(config_invalid("request.searches must be a list"));
    };
    if !(1..=MAX_SEARCHES).contains(&count) {
        return Err(config_invalid(format!(
            "Expected between 1 and {MAX_SEARCHES} searches"
        )));
    }
    let searches = items_of(&searches, "searches")?;
    budget.charge(2 + count)?;
    let merge = fields.get("merge")?;
    fields.finish()?;
    if mode != Some(MultiSearchMode::Merged) && merge.is_some() {
        return Err(config_invalid("Only a merged search accepts merge"));
    }
    let mut converted = ConvertedMulti {
        request: MultiQuery {
            mode,
            searches: Vec::with_capacity(count),
            merge: merge
                .as_ref()
                .map(|value| merge_options(value, &mut budget))
                .transpose()?,
        },
        refused: Vec::new(),
    };
    for (at, item) in searches.iter().enumerate() {
        target(item, at, &mut converted, &mut budget)?;
    }
    Ok(converted)
}

fn entry<'py>(py: Python<'py>, item: &IndependentEntry) -> PyResult<Bound<'py, PyDict>> {
    let dict = PyDict::new(py);
    dict.set_item("index", &item.index)?;
    let error = PyDict::new(py);
    match &item.result {
        Ok(result) => match query_result(py, result) {
            Ok(answer) => {
                dict.set_item("result", answer)?;
                return Ok(dict);
            }
            Err(failure) if failure.is_instance_of::<PyNarsilError>(py) => {
                error.set_item("code", failure.value(py).getattr("code")?)?;
                error.set_item("message", failure.value(py).getattr("message")?)?;
            }
            Err(failure) => return Err(failure),
        },
        Err(failure) => {
            error.set_item("code", failure.spec_code())?;
            error.set_item("message", failure.message())?;
            if let Some(details) = failure.details() {
                error.set_item("details", map_to_py(py, details)?)?;
            }
        }
    }
    dict.set_item("error", error)?;
    Ok(dict)
}

pub(crate) fn multi_result<'py>(
    py: Python<'py>,
    result: &MultiResult,
) -> PyResult<Bound<'py, PyDict>> {
    let mut budget = Budget::response();
    match result {
        MultiResult::Merged(page) => {
            let dict = merged_result(py, page)?;
            budget.check_response(&dict, 0).map_err(to_py_err)?;
            Ok(dict)
        }
        MultiResult::Independent(results) => {
            let dict = PyDict::new(py);
            let entries = PyList::empty(py);
            budget
                .charge(r#"{"results":[]}"#.len())
                .map_err(to_py_err)?;
            for item in results {
                let answer = entry(py, item)?;
                budget.charge(1).map_err(to_py_err)?;
                budget.check_response(&answer, 2).map_err(to_py_err)?;
                entries.append(answer)?;
            }
            dict.set_item("results", entries)?;
            Ok(dict)
        }
    }
}
