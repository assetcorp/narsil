mod support;

use narsil::{
    AdapterError, AdapterSetting, EmbeddingAdapter, EmbeddingConfig, EmbeddingPurpose, ErrorCode,
    IndexConfig, Map, MergeOptions, MultiQuery, MultiResult, MultiSearchMode, Narsil, QueryParams,
    Ranking, SearchTarget, Value, VectorQuery, parse_json,
};
use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering},
};
use support::{ScratchDirectory, WHOLE_DOCUMENT, portable::Tier};

struct Model {
    minimum: usize,
    queries: AtomicUsize,
}

impl EmbeddingAdapter for Model {
    fn dimensions(&self) -> usize {
        4
    }

    fn min_dimensions(&self) -> usize {
        self.minimum
    }

    fn embed(&self, input: &str, purpose: EmbeddingPurpose) -> Result<Vec<f32>, AdapterError> {
        if purpose == EmbeddingPurpose::Query {
            self.queries.fetch_add(1, Ordering::Relaxed);
        }
        Ok(match input {
            "empty" => vec![0., 0., 1., 1.],
            "broken" => vec![3., 4., 1., f32::NAN],
            "incomplete" => vec![3., 4.],
            _ => vec![3., 4., 12., 9.],
        })
    }
}

fn model(minimum: usize) -> Arc<Model> {
    Arc::new(Model {
        minimum,
        queries: AtomicUsize::new(0),
    })
}

fn config(length: u32) -> IndexConfig {
    IndexConfig {
        schema: parse_json(&format!(r#"{{"title":"string","v":"vector[{length}]"}}"#)).unwrap(),
        embedding: Some(EmbeddingConfig {
            dimensions: Some(length),
            adapter: Some(AdapterSetting::Named("catalogue".into())),
            fields: vec![("v".into(), vec!["title".into()])],
        }),
        ..Default::default()
    }
}

fn document(id: &str) -> Map {
    [("id", Value::from(id)), ("title", Value::from(id))]
        .into_iter()
        .collect()
}

fn query(text: &str) -> QueryParams {
    QueryParams {
        vector: Some(VectorQuery {
            field: "v".into(),
            text: Some(text.into()),
            similarity: Some(0.99),
            ..Default::default()
        }),
        ..Default::default()
    }
}

#[test]
fn one_model_serves_different_lengths_after_a_restart_and_restore() {
    let dir = ScratchDirectory::new("embedding-length");
    let source = Tier::Log.open(dir.path());
    source
        .register_embedding_adapter("catalogue", model(2))
        .unwrap();
    source.create_index("short", config(2)).unwrap();
    source.insert("short", document("atlas"), None).unwrap();
    let mut snapshot = Vec::new();
    source.snapshot("short", &mut snapshot).unwrap();
    source.shutdown().unwrap();
    let engine = Tier::Log.open(dir.path());
    let adapter = model(2);
    engine
        .register_embedding_adapter("catalogue", adapter.clone())
        .unwrap();
    engine.restore("copy", &mut snapshot.as_slice()).unwrap();
    engine.create_index("long", config(3)).unwrap();
    assert_eq!(
        engine
            .register_embedding_adapter("catalogue", model(3))
            .unwrap_err()
            .code(),
        ErrorCode::EMBEDDING_DIMENSION_MISMATCH
    );
    for index in ["short", "copy", "long"] {
        let batch = engine
            .insert_batch(index, vec![document("map"), document("chart")])
            .unwrap();
        assert!(batch.failed.is_empty());
        let expected = if index == "long" {
            vec![3.0f32 / 13., 4. / 13., 12. / 13.]
        } else {
            vec![0.6, 0.8]
        };
        for id in if index == "long" {
            vec!["map"]
        } else {
            vec!["atlas", "map"]
        } {
            let doc = engine
                .get_with(index, id, Some(&WHOLE_DOCUMENT))
                .unwrap()
                .unwrap();
            assert_eq!(
                doc.get("v"),
                Some(&Value::Array(
                    expected.iter().map(|&v| Value::Number(v.into())).collect()
                ))
            );
        }
    }
    let request = MultiQuery {
        mode: Some(MultiSearchMode::Merged),
        searches: ["short", "copy", "long"]
            .into_iter()
            .map(|index| SearchTarget {
                index: index.into(),
                query: query("chart"),
                ..Default::default()
            })
            .collect(),
        merge: Some(MergeOptions {
            ranking: Some(Ranking::Rank),
            ..Default::default()
        }),
    };
    let MultiResult::Merged(page) = engine.multi_query(&request).unwrap() else {
        panic!()
    };
    assert_eq!(page.hits.len(), 8);
    assert_eq!(adapter.queries.load(Ordering::Relaxed), 1);
    engine.shutdown().unwrap();
}

#[test]
fn a_short_index_refuses_invalid_lengths_and_checks_the_discarded_tail() {
    let engine = Narsil::new();
    assert_eq!(
        engine
            .register_embedding_adapter("catalogue", model(5))
            .unwrap_err()
            .code(),
        ErrorCode::EMBEDDING_CONFIG_INVALID
    );
    engine
        .register_embedding_adapter("catalogue", model(2))
        .unwrap();
    engine
        .register_embedding_adapter("archive", model(4))
        .unwrap();
    engine
        .register_embedding_adapter("catalogue", model(2))
        .unwrap();
    let mut unknown = config(2);
    unknown.embedding.as_mut().unwrap().adapter = Some(AdapterSetting::Named("missing".into()));
    let error = engine.create_index("short", unknown).unwrap_err();
    assert_eq!(
        error.details().unwrap().get("available"),
        Some(&Value::from(vec!["catalogue", "archive"]))
    );
    for length in [1, 5] {
        assert_eq!(
            engine
                .create_index("short", config(length))
                .unwrap_err()
                .code(),
            ErrorCode::EMBEDDING_DIMENSION_MISMATCH
        );
    }
    engine.create_index("short", config(2)).unwrap();
    for (text, code) in [
        ("empty", ErrorCode::EMBEDDING_FAILED),
        ("broken", ErrorCode::EMBEDDING_FAILED),
        ("incomplete", ErrorCode::EMBEDDING_DIMENSION_MISMATCH),
    ] {
        assert_eq!(
            engine
                .insert("short", document(text), None)
                .unwrap_err()
                .code(),
            code
        );
        assert!(engine.get("short", text).unwrap().is_none());
        assert_eq!(
            engine.query("short", &query(text)).unwrap_err().code(),
            code
        );
    }
}
