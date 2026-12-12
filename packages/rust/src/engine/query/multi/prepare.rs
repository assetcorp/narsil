use super::super::{
    MAX_PREFIX_LENGTH, MAX_TOLERANCE, plan_search, require_integer_up_to, require_sortable_fields,
    require_usable_query_fields, require_vector_searchable, rerank_query_text, resolve_vector_text,
};
use super::{
    Control, IndexState, MergeOptions, MultiQuery, Ranking, SearchPlan, bad_field, guarded,
    incompatible, invalid,
};
use crate::{EmbeddingAdapter, Metric, QueryParams, Result, ScoringMode};
use std::collections::{BTreeMap, HashSet};
use std::sync::Arc;

pub(super) struct Target {
    pub index: Arc<IndexState>,
    pub params: QueryParams,
    pub plan: SearchPlan,
    pub fields: BTreeMap<String, String>,
    pub weight: f64,
    pub default_text: Option<String>,
}

impl Target {
    pub fn local<'a>(&'a self, path: &'a str) -> &'a str {
        self.fields.get(path).map_or(path, String::as_str)
    }
    pub fn common<'a>(&'a self, path: &'a str) -> &'a str {
        self.fields
            .iter()
            .find(|(_, value)| *value == path)
            .map_or(path, |(key, _)| key)
    }
    fn adapter(&self, field: &str) -> Option<Arc<dyn EmbeddingAdapter>> {
        let config = self.index.config();
        config
            .embedding
            .as_ref()?
            .fields
            .iter()
            .find(|(f, _)| f == field)?;
        self.index.vectors.embedding_adapter()
    }
    fn compatible_vector(&self, other: &Self) -> bool {
        let (Some(a), Some(b)) = (&self.params.vector, &other.params.vector) else {
            return false;
        };
        if a.value != b.value
            || a.metric.unwrap_or(Metric::Cosine) != b.metric.unwrap_or(Metric::Cosine)
        {
            return false;
        }
        let left = guarded(&self.index.multi.spaces).get(&a.field).cloned();
        let right = guarded(&other.index.multi.spaces).get(&b.field).cloned();
        if left.is_some() || right.is_some() {
            return left == right;
        }
        matches!((self.adapter(&a.field),other.adapter(&b.field)),(Some(a),Some(b)) if Arc::ptr_eq(&a,&b))
    }
}

fn local_options(p: &QueryParams) -> Result<()> {
    let QueryParams {
        term: _,
        fields: _,
        filters: _,
        boost: _,
        bm25: _,
        scoring: _,
        min_score: _,
        term_match: _,
        tolerance: _,
        prefix_length: _,
        prefix: _,
        partial_words: _,
        exact: _,
        highlight: _,
        mode: _,
        vector: _,
        include_score_components: _,
        document: _,
        facets,
        sort,
        group,
        limit,
        offset,
        search_after,
        pinned,
        hybrid,
        rerank,
        include_scores,
    } = p;
    if facets.is_some()
        || sort.is_some()
        || group.is_some()
        || limit.is_some()
        || offset.is_some()
        || search_after.is_some()
        || pinned.is_some()
        || hybrid.is_some()
        || rerank.is_some()
        || include_scores.is_some()
    {
        return Err(invalid("Merged search options must appear in merge"));
    }
    Ok(())
}

type Embeddings = Vec<(Arc<dyn EmbeddingAdapter>, String, Vec<f32>)>;

fn resolve(index: &IndexState, q: &QueryParams, cache: &mut Embeddings) -> Result<QueryParams> {
    let Some(clause) = &q.vector else {
        return Ok(q.clone());
    };
    let Some(text) = &clause.text else {
        if clause.value.is_none() {
            return Err(incompatible("A vector ranking requires a query vector"));
        }
        return Ok(q.clone());
    };
    let adapter = index.vectors.embedding_adapter();
    if let Some(adapter) = &adapter
        && clause.value.is_none()
        && let Some((_, _, value)) = cache
            .iter()
            .find(|(a, t, _)| Arc::ptr_eq(adapter, a) && t == text)
    {
        let mut p = q.clone();
        if let Some(v) = &mut p.vector {
            v.value = Some(value.clone());
            v.text = None;
        }
        return Ok(p);
    }
    let p = resolve_vector_text(index, q, None)?.params.into_owned();
    if let Some(adapter) = adapter
        && let Some(value) = p.vector.as_ref().and_then(|v| v.value.as_ref())
    {
        cache.push((adapter, text.clone(), value.clone()));
    }
    Ok(p)
}

fn mapped(target: &mut Target, merge: &MergeOptions) -> Result<()> {
    let mut destinations = HashSet::new();
    for (field, path) in &target.fields {
        if field.is_empty() || path.is_empty() || !destinations.insert(path) {
            return Err(bad_field());
        }
    }
    for field in &target.index.schema.fields {
        if target.local(target.common(&field.path)) != field.path {
            return Err(bad_field());
        }
    }
    target.params.sort = merge.sort.clone().map(|mut fields| {
        for entry in &mut fields {
            entry.field = target.local(&entry.field).to_owned();
        }
        fields
    });
    target.params.facets = merge.facets.clone().map(|mut facets| {
        for (field, spec) in &mut facets {
            *field = target.local(field).to_owned();
            spec.limit = None;
        }
        facets
    });
    target.params.group = merge.group.clone().map(|mut group| {
        group.reduce = None;
        for path in &mut group.fields {
            *path = target.local(path).to_owned();
        }
        group
    });
    target.params.include_scores = merge.include_scores;
    let q = &target.params;
    require_integer_up_to("tolerance", q.tolerance, MAX_TOLERANCE)?;
    require_integer_up_to("prefixLength", q.prefix_length, MAX_PREFIX_LENGTH)?;
    require_sortable_fields(&target.index, q.sort.as_deref())?;
    require_usable_query_fields(&target.index, q)?;
    require_vector_searchable(&target.index, q, target.plan)
}

fn check_fields(targets: &[Target], merge: &MergeOptions) -> Result<()> {
    let paths = merge
        .sort
        .iter()
        .flatten()
        .map(|s| &s.field)
        .chain(merge.facets.iter().flatten().map(|(field, _)| field))
        .chain(merge.group.iter().flat_map(|g| &g.fields))
        .chain(merge.rerank.iter().flat_map(|r| &r.fields));
    for path in paths {
        let mut kind = None;
        for t in targets {
            let local = t.local(path);
            if t.common(local) != path {
                return Err(bad_field());
            }
            if let Some(field) = t.index.schema.field_type(local) {
                if kind.is_some_and(|k| k != field) {
                    return Err(bad_field());
                }
                kind = Some(field);
            }
        }
    }
    Ok(())
}

pub(super) fn prepare(
    control: &Control<'_>,
    request: &mut MultiQuery,
    merge: &MergeOptions,
) -> Result<Vec<Target>> {
    let rank = merge.ranking == Some(Ranking::Rank);
    let shared = !rank && merge.sort.is_none();
    if merge.k.is_some_and(|k| !rank || k == 0) {
        return Err(invalid("Only rank order accepts a positive k"));
    }
    let mut indices = HashSet::new();
    for item in &request.searches {
        local_options(&item.query)?;
        if !indices.insert(&item.index) {
            return Err(invalid("A merged search requires distinct indexes"));
        }
        if item
            .weight
            .is_some_and(|w| !rank || !w.is_finite() || w <= 0.)
        {
            return Err(invalid("Only rank order accepts a positive finite weight"));
        }
    }
    for pin in merge.pinned.iter().flatten() {
        if !indices.contains(&pin.index) {
            return Err(invalid("A pin must refer to a requested index"));
        }
    }
    let mut targets = Vec::new();
    let mut cache = Vec::new();
    for item in &mut request.searches {
        control.check()?;
        let engine = &control.engine.inner;
        let index = engine.open_index(&item.index)?;
        if !engine.plugins.is_empty() {
            engine.plugins.before_search(&item.index, &mut item.query)?;
            local_options(&item.query)?;
        }
        let mut params = resolve(&index, &item.query, &mut cache)?;
        let plan = plan_search(&params)?;
        if let (Some(clause), Some(floor)) = (&mut params.vector, params.min_score) {
            clause.similarity = Some(floor.max(clause.similarity.unwrap_or(f64::NEG_INFINITY)));
        }
        if plan != SearchPlan::Vector {
            if shared && params.scoring.is_some_and(|s| s != ScoringMode::Dfs) {
                return Err(incompatible("Shared keyword scores require DFS"));
            }
            let effective = if shared {
                ScoringMode::Dfs
            } else {
                params
                    .scoring
                    .or(index.config().default_scoring)
                    .unwrap_or(ScoringMode::Local)
            };
            item.query.scoring = Some(effective);
            params.scoring = Some(effective);
        }
        let mut target = Target {
            index,
            params,
            plan,
            weight: item.weight.unwrap_or(1.),
            fields: item.field_map.clone().unwrap_or_default(),
            default_text: rerank_query_text(&item.query),
        };
        mapped(&mut target, merge)?;
        targets.push(target);
    }
    check_fields(&targets, merge)?;
    if shared {
        let mut vectors = targets.iter().filter(|t| t.plan != SearchPlan::Text);
        if let Some(first) = vectors.next()
            && !vectors.all(|v| first.compatible_vector(v))
        {
            return Err(incompatible(
                "Vector scores require the same vector, metric and embedding space",
            ));
        }
    }
    Ok(targets)
}
