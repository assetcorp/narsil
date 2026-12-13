use narsil::{
    IndexedPin, MAX_SEARCHES, Map, MergeOptions, MultiQuery, MultiSearchMode, QueryParams, Ranking,
    SearchTarget, Value, parse_plain_json, validate_index_name,
};
use std::collections::{BTreeMap, HashSet};

use super::constants::MAX_DEPTH;
use crate::errors::{Outcome, ServerError, server_codes};
use crate::handlers::search::regex_check;
use crate::search::{
    check_options, query_params, safe_whole, shaped_query, validate_query, with_server_query_limits,
};
use crate::state::ServerState;

const MERGE_KEYS: &[&str] = &[
    "limit",
    "offset",
    "searchAfter",
    "facets",
    "group",
    "sort",
    "hybrid",
    "pinned",
    "rerank",
    "includeScores",
];

pub(super) struct Parsed {
    pub request: MultiQuery,
    pub entries: Vec<(String, Option<ServerError>)>,
}

fn invalid() -> ServerError {
    ServerError::config_invalid("Invalid multi-search request")
}

fn json_error() -> ServerError {
    ServerError::coded(
        server_codes::INVALID_JSON,
        "The body must contain valid JSON with unique keys",
    )
}

fn property_count(value: &Value) -> usize {
    match value {
        Value::Array(values) => values.iter().map(property_count).sum(),
        Value::Object(map) => map.len() + map.values().map(property_count).sum::<usize>(),
        _ => 0,
    }
}

fn read(raw: &[u8]) -> Outcome<Value> {
    if raw.is_empty() {
        return Err(ServerError::coded(
            server_codes::EMPTY_BODY,
            "Request body is empty",
        ));
    }
    let text = std::str::from_utf8(raw).map_err(|_| json_error())?;
    let mut depth = 0usize;
    let mut properties = 0;
    let mut bytes = raw.iter();
    while let Some(&byte) = bytes.next() {
        match byte {
            b'"' => {
                while let Some(&inside) = bytes.next() {
                    match inside {
                        b'"' => break,
                        b'\\' => {
                            bytes.next();
                        }
                        _ => {}
                    }
                }
            }
            b'{' | b'[' => {
                depth += 1;
                if depth > MAX_DEPTH {
                    return Err(json_error());
                }
            }
            b'}' | b']' => depth = depth.saturating_sub(1),
            b':' => properties += 1,
            _ => {}
        }
    }
    let value = parse_plain_json(text).map_err(|_| json_error())?;
    if properties != property_count(&value) {
        return Err(json_error());
    }
    Ok(value)
}

fn object(value: Value) -> Outcome<Map> {
    match value {
        Value::Object(fields) => Ok(fields),
        _ => Err(invalid()),
    }
}

fn take(fields: &mut Map, key: &str) -> Option<Value> {
    fields.remove(key).filter(|v| !v.is_null())
}

fn string(value: Option<Value>) -> Outcome<String> {
    match value {
        Some(Value::String(value)) => Ok(value),
        _ => Err(invalid()),
    }
}

fn checked(state: &ServerState, mut params: Map, local: bool, merge: bool) -> Outcome<QueryParams> {
    if (local || merge)
        && params
            .keys()
            .any(|key| MERGE_KEYS.contains(&key.as_str()) != merge)
    {
        return Err(invalid());
    }
    if let Some(Value::Object(group)) = params.get_mut("group") {
        if group.get("reduce").is_some_and(Value::is_null) {
            group.remove("reduce");
        }
        if !matches!(group.get("fields"), Some(Value::Array(_))) {
            return Err(invalid());
        }
    }
    check_options(&params)?;
    let mut params = shaped_query(params)?;
    validate_query(&params, &state.limits)?;
    regex_check(state, &params)?;
    if !local {
        let mut limits = state.limits.clone();
        if merge
            && let Some(depth) = params
                .get("hybrid")
                .and_then(Value::as_object)
                .and_then(|h| h.get("depth"))
                .and_then(safe_whole)
        {
            limits.max_rerank_window = limits.max_rerank_window.min(depth);
        }
        params = with_server_query_limits(params, &limits);
    }
    let window = state.engine.max_rerank_window();
    #[cfg(feature = "cluster")]
    let window = state
        .cluster
        .as_ref()
        .map_or(window, |node| node.max_rerank_window());
    query_params(&params, window)
}

fn merge_options(state: &ServerState, mut fields: Map) -> Outcome<MergeOptions> {
    let ranking = match take(&mut fields, "ranking") {
        None => None,
        Some(Value::String(value)) if value == "score" => Some(Ranking::Score),
        Some(Value::String(value)) if value == "rank" => Some(Ranking::Rank),
        _ => return Err(invalid()),
    };
    let k = take(&mut fields, "k")
        .map(|v| {
            safe_whole(&v)
                .and_then(|n| u32::try_from(n).ok())
                .filter(|n| *n > 0 && ranking == Some(Ranking::Rank))
                .ok_or_else(invalid)
        })
        .transpose()?;
    let mut indexes = Vec::new();
    if let Some(pins) = fields.get_mut("pinned").filter(|pins| !pins.is_null()) {
        let Value::Array(pins) = pins else {
            return Err(invalid());
        };
        for pin in pins {
            let Value::Object(pin) = pin else {
                return Err(invalid());
            };
            if pin.get("docId").and_then(Value::as_str).is_none()
                || pin.get("position").and_then(safe_whole).is_none()
            {
                return Err(invalid());
            }
            indexes.push(string(pin.remove("index"))?);
        }
    }
    let query = checked(state, fields, false, true)?;
    Ok(MergeOptions {
        ranking,
        k,
        sort: query.sort,
        facets: query.facets,
        group: query.group,
        hybrid: query.hybrid,
        rerank: query.rerank,
        include_scores: query.include_scores,
        limit: query.limit,
        offset: query.offset,
        search_after: query.search_after,
        pinned: query.pinned.map(|pins| {
            indexes
                .into_iter()
                .zip(pins)
                .map(|(index, pin)| IndexedPin {
                    index,
                    doc_id: pin.doc_id,
                    position: pin.position,
                })
                .collect()
        }),
    })
}

fn mapping(value: Value) -> Outcome<BTreeMap<String, String>> {
    let mut seen = HashSet::new();
    object(value)?
        .into_iter()
        .map(|(key, value)| {
            if let Value::String(local) = value
                && !key.is_empty()
                && !local.is_empty()
                && seen.insert(local.clone())
            {
                return Ok((key, local));
            }
            Err(ServerError::coded(
                "SEARCH_INVALID_FIELD",
                "Invalid or ambiguous field mapping",
            ))
        })
        .collect()
}

pub(super) fn parse(state: &ServerState, raw: &[u8]) -> Outcome<Parsed> {
    let mut root = object(read(raw)?)?;
    let mode = match take(&mut root, "mode") {
        None => MultiSearchMode::Independent,
        Some(Value::String(value)) if value == "independent" => MultiSearchMode::Independent,
        Some(Value::String(value)) if value == "merged" => MultiSearchMode::Merged,
        _ => return Err(invalid()),
    };
    let merged = mode == MultiSearchMode::Merged;
    let Some(Value::Array(searches)) = root.remove("searches") else {
        return Err(invalid());
    };
    let merge = take(&mut root, "merge");
    if !root.is_empty()
        || searches.is_empty()
        || searches.len() > MAX_SEARCHES
        || (!merged && merge.is_some())
    {
        return Err(invalid());
    }
    let merge = if merged {
        Some(merge_options(
            state,
            merge.map(object).transpose()?.unwrap_or_default(),
        )?)
    } else {
        None
    };
    let mut request = MultiQuery {
        mode: Some(mode),
        searches: Vec::new(),
        merge,
    };
    let mut entries = Vec::new();
    let mut seen = HashSet::new();
    for target in searches {
        let mut fields = object(target)?;
        let index = string(fields.remove("index"))?;
        validate_index_name(&index)?;
        let params = object(fields.remove("query").ok_or_else(invalid)?)?;
        let mapping_value = take(&mut fields, "fieldMap");
        let weight = take(&mut fields, "weight");
        if !fields.is_empty()
            || (!merged && (mapping_value.is_some() || weight.is_some()))
            || (merged && !seen.insert(index.clone()))
        {
            return Err(invalid());
        }
        let weight = match weight {
            None => None,
            Some(Value::Number(w))
                if w.is_finite()
                    && w > 0.0
                    && request.merge.as_ref().and_then(|m| m.ranking) == Some(Ranking::Rank) =>
            {
                Some(w)
            }
            _ => return Err(invalid()),
        };
        let field_map = mapping_value.map(mapping).transpose()?;
        match checked(state, params, merged, false) {
            Ok(query) => {
                entries.push((index.clone(), None));
                request.searches.push(SearchTarget {
                    index,
                    query,
                    weight,
                    field_map,
                });
            }
            Err(error) if !merged => entries.push((index, Some(error))),
            Err(error) => return Err(error),
        }
    }
    if request
        .merge
        .as_ref()
        .and_then(|m| m.pinned.as_ref())
        .is_some_and(|pins| pins.iter().any(|pin| !seen.contains(&pin.index)))
    {
        return Err(invalid());
    }
    Ok(Parsed { request, entries })
}
