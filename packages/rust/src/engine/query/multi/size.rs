use super::{
    IndependentEntry, MergedResult, MultiQuery, capacity,
    constants::{MAX_BINDING_BYTES, MAX_RESPONSE_BYTES},
};
use crate::{
    DocumentProjection, ErrorCode, FacetResult, Hit, Map, NarsilError, QueryParams, Result, Value,
};

const MAX_DEPTH: usize = 64;

struct Budget(usize);

impl Budget {
    fn take(&mut self, bytes: usize) -> Option<()> {
        self.0 = self.0.checked_sub(bytes)?;
        Some(())
    }

    fn text(&mut self, s: &str) -> Option<()> {
        self.take(2 + s.len())?;
        for b in s.bytes() {
            match b {
                b'"' | b'\\' | 8 | 9 | 10 | 12 | 13 => self.take(1)?,
                0..=31 => self.take(5)?,
                _ => {}
            }
        }
        Some(())
    }

    fn strings(&mut self, fields: &[String]) -> Option<()> {
        for field in fields {
            self.text(field)?;
        }
        Some(())
    }

    fn object(&mut self, map: &Map, depth: usize) -> Option<()> {
        self.take(2)?;
        for (key, value) in map.iter() {
            self.text(key)?;
            self.take(2)?;
            self.value(value, depth + 1)?;
        }
        Some(())
    }

    fn value(&mut self, value: &Value, depth: usize) -> Option<()> {
        if depth > MAX_DEPTH {
            return None;
        }
        match value {
            Value::String(s) => self.text(s),
            Value::Bytes(bytes) => self.take(bytes.len().checked_mul(4)?),
            Value::Object(map) => self.object(map, depth),
            Value::Array(values) => {
                self.take(values.len() + 2)?;
                for v in values {
                    self.value(v, depth + 1)?;
                }
                Some(())
            }
            Value::Number(n) => self.take(crate::value::number_to_text(*n).len()),
            Value::Timestamp(_) => self.take(32),
            _ => self.take(5),
        }
    }

    fn query(&mut self, q: &QueryParams) -> Option<()> {
        if let Some(term) = &q.term {
            self.text(term)?;
        }
        if let Some(fields) = &q.fields {
            self.strings(fields)?;
        }
        if let Some(filter) = &q.filters {
            self.value(filter, 0)?;
        }
        if let Some(v) = &q.vector {
            self.text(&v.field)?;
            if let Some(text) = &v.text {
                self.text(text)?;
            }
            if let Some(values) = &v.value {
                self.take(values.len().checked_mul(size_of::<f32>())?)?;
            }
        }
        for (k, _) in q.boost.iter().flatten() {
            self.text(k)?;
            self.take(8)?;
        }
        for (k, _) in q.bm25.iter().flat_map(|b| b.fields.iter().flatten()) {
            self.text(k)?;
            self.take(16)?;
        }
        if let Some(h) = &q.highlight {
            self.strings(&h.fields)?;
            for tag in [&h.pre_tag, &h.post_tag].into_iter().flatten() {
                self.text(tag)?;
            }
        }
        if let Some(DocumentProjection::Fields {
            include, exclude, ..
        }) = &q.document
        {
            for fields in [include, exclude].into_iter().flatten() {
                self.strings(fields)?;
            }
        }
        for pin in q.pinned.iter().flatten() {
            self.text(&pin.doc_id)?;
            self.take(8)?;
        }
        self.options(q)
    }

    fn options(&mut self, q: &QueryParams) -> Option<()> {
        if let Some(s) = &q.search_after {
            self.text(s)?;
        }
        for item in q.sort.iter().flatten() {
            self.text(&item.field)?;
        }
        if let Some(group) = &q.group {
            self.strings(&group.fields)?;
        }
        if let Some(r) = &q.rerank {
            self.text(&r.adapter)?;
            self.strings(&r.fields)?;
            if let Some(text) = &r.query {
                self.text(text)?;
            }
        }
        for (k, spec) in q.facets.iter().flatten() {
            self.text(k)?;
            if let Some(ranges) = &spec.ranges {
                self.take(ranges.len().checked_mul(16)?)?;
            }
        }
        Some(())
    }

    fn request(&mut self, r: &MultiQuery) -> Option<()> {
        for t in &r.searches {
            self.text(&t.index)?;
            self.query(&t.query)?;
            for (k, v) in t.field_map.iter().flatten() {
                self.text(k)?;
                self.text(v)?;
            }
        }
        if let Some(m) = &r.merge {
            for p in m.pinned.iter().flatten() {
                self.text(&p.index)?;
                self.text(&p.doc_id)?;
                self.take(8)?;
            }
            if let Some(s) = &m.search_after {
                self.text(s)?;
            }
            for item in m.sort.iter().flatten() {
                self.text(&item.field)?;
            }
            if let Some(g) = &m.group {
                self.strings(&g.fields)?;
            }
            if let Some(r) = &m.rerank {
                self.strings(&r.fields)?;
                self.text(&r.adapter)?;
                if let Some(q) = &r.query {
                    self.text(q)?;
                }
            }
            for (key, spec) in m.facets.iter().flatten() {
                self.text(key)?;
                if let Some(ranges) = &spec.ranges {
                    self.take(ranges.len().checked_mul(16)?)?;
                }
            }
        }
        Some(())
    }

    fn hit(&mut self, hit: &Hit) -> Option<()> {
        self.take(64)?;
        self.text(&hit.id)?;
        self.object(&hit.document, 0)?;
        if let Some(s) = &hit.score_components {
            for values in [&s.term_frequencies, &s.field_lengths, &s.idf] {
                for (field, _) in values {
                    self.text(field)?;
                    self.take(24)?;
                }
            }
        }
        for (field, h) in hit.highlights.iter().flatten() {
            self.text(field)?;
            self.text(&h.snippet)?;
            self.take(h.positions.len().checked_mul(48)?)?;
        }
        Some(())
    }

    fn facets(
        &mut self,
        facets: &Option<Vec<(String, FacetResult)>>,
        cursor: &Option<String>,
    ) -> Option<()> {
        self.take(256)?;
        if let Some(s) = cursor {
            self.text(s)?;
        }
        for (field, facet) in facets.iter().flatten() {
            self.text(field)?;
            self.take(64)?;
            for (k, _) in &facet.values {
                self.text(k)?;
                self.take(20)?;
            }
        }
        Some(())
    }

    fn group(
        &mut self,
        values: &[(String, Option<Value>)],
        reduced: &Option<Value>,
        error: &Option<String>,
    ) -> Option<()> {
        for (k, value) in values {
            self.text(k)?;
            if let Some(v) = value {
                self.value(v, 0)?;
            }
        }
        if let Some(v) = reduced {
            self.value(v, 0)?;
        }
        if let Some(e) = error {
            self.text(e)?;
        }
        self.take(48)
    }

    fn item(&mut self, entry: &IndependentEntry) -> Option<()> {
        self.text(&entry.index)?;
        match &entry.result {
            Ok(result) => {
                self.facets(&result.facets, &result.cursor)?;
                for hit in &result.hits {
                    self.hit(hit)?;
                }
                for group in result.groups.iter().flatten() {
                    self.group(&group.values, &group.reduced, &group.reducer_error)?;
                    for hit in &group.hits {
                        self.hit(hit)?;
                    }
                }
            }
            Err(e) => {
                self.text(e.message())?;
                if let Some(details) = e.details() {
                    self.object(details, 0)?;
                }
            }
        }
        Some(())
    }
}

fn overflow() -> NarsilError {
    NarsilError::new(
        ErrorCode::SEARCH_RESPONSE_TOO_LARGE,
        "The response exceeds the multi-search byte limit",
    )
}

pub(super) fn input(request: &MultiQuery) -> Result<()> {
    Budget(MAX_BINDING_BYTES)
        .request(request)
        .ok_or_else(capacity)
}

pub(super) fn entry(entry: &IndependentEntry, used: &mut usize) -> Result<()> {
    let mut budget = Budget(MAX_RESPONSE_BYTES - *used);
    budget.item(entry).ok_or_else(overflow)?;
    *used = MAX_RESPONSE_BYTES - budget.0;
    Ok(())
}

pub(super) fn response(r: &MergedResult) -> Result<()> {
    let mut b = Budget(MAX_RESPONSE_BYTES);
    b.facets(&r.facets, &r.cursor).ok_or_else(overflow)?;
    for h in &r.hits {
        b.text(&h.index)
            .and_then(|_| b.hit(&h.hit))
            .ok_or_else(overflow)?;
    }
    for g in r.groups.iter().flatten() {
        b.group(&g.values, &g.reduced, &g.reducer_error)
            .ok_or_else(overflow)?;
        for h in &g.hits {
            b.text(&h.index)
                .and_then(|_| b.hit(&h.hit))
                .ok_or_else(overflow)?;
        }
    }
    Ok(())
}
