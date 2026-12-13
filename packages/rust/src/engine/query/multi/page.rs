use super::super::cursor::{
    codec::{decode_sort_key, non_finite_score},
    constants::{MAX_CURSOR_ANCHOR_CODE_POINTS, MAX_CURSOR_UTF16_UNITS},
};
use super::super::sort_keys::SortPlan;
use super::{Context, MergeOptions, RESULT_WINDOW, constants::MAX_EXACT, native, ranking::Row};
use crate::ordering::{KeyBatch, OwnedSortValue};
use crate::search::rankings::merged_places;
use crate::util::base64;
use crate::value::{Map, Value, number_to_text, parse_json_raw, write_plain_json};
use crate::{ErrorCode, NarsilError, Result};

#[derive(Clone)]
pub(super) struct Anchor {
    pub target: usize,
    pub id: String,
    pub score: Option<f64>,
    pub key: Option<Vec<OwnedSortValue>>,
}

pub(super) struct Cursor {
    pub depth: usize,
    pub binding: String,
    pub anchor: Option<Anchor>,
}

pub(super) fn bad_cursor() -> NarsilError {
    NarsilError::new(
        ErrorCode::SEARCH_INVALID_CURSOR,
        "Invalid merged search cursor",
    )
}

fn integer(map: &Map, key: &str) -> Result<usize> {
    match map.get(key) {
        Some(Value::Number(n))
            if *n >= 0. && n.fract() == 0. && *n <= MAX_EXACT as f64 && *n <= usize::MAX as f64 =>
        {
            Ok(*n as usize)
        }
        _ => Err(bad_cursor()),
    }
}

fn members(json: &str) -> usize {
    let mut quoted = false;
    let mut escape = false;
    let mut count = 0;
    for byte in json.bytes() {
        if escape {
            escape = false;
        } else if byte == b'\\' && quoted {
            escape = true;
        } else if byte == b'"' {
            quoted = !quoted;
        } else if byte == b':' && !quoted {
            count += 1;
        }
    }
    count
}

impl Cursor {
    pub fn read(merge: &MergeOptions, binding: String, targets: usize) -> Result<Self> {
        let Some(encoded) = merge.search_after.as_ref() else {
            return Ok(Self {
                depth: 0,
                binding,
                anchor: None,
            });
        };
        if encoded.len() > MAX_CURSOR_UTF16_UNITS {
            return Err(bad_cursor());
        }
        let bytes = base64::decode_exact(encoded).ok_or_else(bad_cursor)?;
        let text = std::str::from_utf8(&bytes).map_err(|_| bad_cursor())?;
        let Ok(Value::Object(map)) = parse_json_raw(text) else {
            return Err(bad_cursor());
        };
        let depth = integer(&map, "d")?;
        if depth == 0
            || members(text) != map.len()
            || integer(&map, "m")? != 1
            || map.get("q") != Some(&Value::String(binding.clone()))
        {
            return Err(bad_cursor());
        }
        if map.len() == 3 && depth <= merge.pinned.as_ref().map_or(0, Vec::len) {
            return Ok(Self {
                depth,
                binding,
                anchor: None,
            });
        }
        let target = integer(&map, "i")?;
        let Some(Value::String(id)) = map.get("a") else {
            return Err(bad_cursor());
        };
        if map.len() != 6
            || target >= targets
            || id.is_empty()
            || id.chars().count() > MAX_CURSOR_ANCHOR_CODE_POINTS
        {
            return Err(bad_cursor());
        }
        let (score, key) = if let Some(sort) = &merge.sort {
            let values = decode_sort_key(map.get("k").ok_or_else(bad_cursor)?)?;
            if values.len() != sort.len() {
                return Err(bad_cursor());
            }
            (
                None,
                Some(values.iter().map(OwnedSortValue::of_cursor).collect()),
            )
        } else {
            let score = match map.get("s") {
                Some(Value::Number(n)) if n.is_finite() => *n,
                Some(Value::String(text)) => non_finite_score(text).ok_or_else(bad_cursor)?,
                _ => return Err(bad_cursor()),
            };
            (Some(score), None)
        };
        Ok(Self {
            depth,
            binding,
            anchor: Some(Anchor {
                target,
                id: id.clone(),
                score,
                key,
            }),
        })
    }

    fn encode(self) -> Result<String> {
        let mut values = vec![
            ("m", Value::Number(1.)),
            ("d", Value::from(self.depth)),
            ("q", Value::String(self.binding)),
        ];
        if let Some(a) = self.anchor {
            values.push(("i", Value::from(a.target)));
            values.push(("a", Value::String(a.id)));
            if let Some(key) = a.key {
                values.push((
                    "k",
                    Value::Array(key.into_iter().map(OwnedSortValue::cursor_value).collect()),
                ));
            } else if let Some(s) = a.score {
                values.push((
                    "s",
                    if s.is_finite() {
                        Value::Number(s)
                    } else {
                        Value::String(number_to_text(s))
                    },
                ));
            }
        }
        let json = write_plain_json(&Value::Object(values.into_iter().collect()));
        let text = base64::encode(json.as_bytes());
        if text.len() > MAX_CURSOR_UTF16_UNITS {
            return Err(bad_cursor());
        }
        Ok(text)
    }
}

fn seek(ctx: &Context<'_>, rows: &[Row], anchor: &Anchor) -> Result<usize> {
    let ordinary = rows.iter().filter(|row| !row.pinned);
    let pairs = ordinary.clone().map(|row| {
        (
            row.hit.id.as_str(),
            ctx.targets[row.target].index.name.as_str(),
        )
    });
    let ids = native::identities(pairs.chain(std::iter::once((
        anchor.id.as_str(),
        ctx.targets[anchor.target].index.name.as_str(),
    ))))?;
    let marker = ids.len() - 1;
    let positions = if let Some(key) = &anchor.key {
        let mut batch = KeyBatch::new(key.len());
        for row in ordinary {
            batch.push_key(row.key.as_deref().ok_or_else(bad_cursor)?)?;
        }
        batch.push_key(key)?;
        let plan = SortPlan::of(ctx.merge.sort.as_deref().ok_or_else(bad_cursor)?);
        batch.select(plan.descending(), &ids)?
    } else {
        let mut scores: Vec<_> = ordinary.map(|row| row.hit.score).collect();
        scores.push(anchor.score.ok_or_else(bad_cursor)?);
        merged_places(
            &[0, marker as u32, ids.len() as u32],
            Some(&scores),
            &ids,
            ids.len(),
        )?
    };
    positions
        .iter()
        .position(|&i| i == marker)
        .ok_or_else(bad_cursor)
}

pub(super) fn select(
    ctx: &Context<'_>,
    mut cursor: Cursor,
    rows: &[Row],
) -> Result<(Vec<usize>, Option<String>)> {
    let w = &ctx.window;
    let entries: Vec<_> = rows
        .iter()
        .map(|row| if row.pinned { 2 } else { 1 })
        .collect();
    let skip = match &cursor.anchor {
        Some(anchor) if !w.positional => seek(ctx, rows, anchor)?,
        _ => 0,
    };
    let page = native::select(&entries, w, cursor.depth, skip)?;
    let positions = page.positions.into_iter().map(|n| n as usize).collect();
    if !w.pageable || page.next == 0 || (w.positional && page.next >= RESULT_WINDOW as u64) {
        return Ok((positions, None));
    }
    cursor.depth = usize::try_from(page.next).map_err(|_| bad_cursor())?;
    if let Some(at) = page.anchor {
        let row = &rows[at];
        cursor.anchor = Some(Anchor {
            target: row.target,
            id: row.hit.id.clone(),
            score: Some(row.hit.score),
            key: row.key.clone(),
        });
    }
    Ok((positions, Some(cursor.encode()?)))
}
