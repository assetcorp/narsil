mod support;

use narsil::{
    AdapterError, AdapterSetting, DurabilityConfig, EmbeddingAdapter, EmbeddingConfig,
    EmbeddingPurpose, ErrorCode, IndexConfig, IndexLifecycleConfig, IndexResidencyState, Map,
    MergeOptions, MultiQuery, MultiResult, MultiSearchMode, Narsil, NarsilConfig, QueryParams,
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
fn invalid_embeddings_only_refuse_the_documents_that_need_them() {
    let engine = Narsil::new();
    engine
        .register_embedding_adapter("catalogue", model(2))
        .unwrap();
    engine.create_index("short", config(2)).unwrap();
    let mut supplied = document("supplied");
    supplied.insert("v", Value::from(vec![3.0, 4.0]));
    let mut anonymous = document("empty");
    anonymous.remove("id");
    let batch = engine
        .insert_batch(
            "short",
            vec![
                document("empty"),
                supplied,
                document("broken"),
                anonymous,
                document("incomplete"),
                document("valid"),
            ],
        )
        .unwrap();
    assert_eq!(batch.succeeded, ["supplied", "valid"]);
    assert_eq!(
        batch
            .failed
            .iter()
            .map(|failure| (failure.doc_id.as_str(), failure.error.code()))
            .collect::<Vec<_>>(),
        [
            ("empty", ErrorCode::EMBEDDING_FAILED),
            ("broken", ErrorCode::EMBEDDING_FAILED),
            ("", ErrorCode::EMBEDDING_FAILED),
            ("incomplete", ErrorCode::EMBEDDING_DIMENSION_MISMATCH),
        ]
    );
    assert_eq!(engine.count_documents("short").unwrap(), 2);
    for (id, expected) in [("supplied", vec![3.0f32, 4.0]), ("valid", vec![0.6, 0.8])] {
        let stored = engine
            .get_with("short", id, Some(&WHOLE_DOCUMENT))
            .unwrap()
            .unwrap();
        assert_eq!(stored.get("v"), Some(&Value::from(expected)));
    }
}

fn require_short_index(engine: &Narsil) {
    let error = engine
        .register_embedding_adapter("catalogue", model(3))
        .unwrap_err();
    assert_eq!(error.code(), ErrorCode::EMBEDDING_DIMENSION_MISMATCH);
    assert_eq!(
        error.details().unwrap().get("indexName"),
        Some(&Value::from("short"))
    );
}

#[test]
fn a_closed_index_requires_its_length_until_drop_or_restore_even_before_the_first_read() {
    let dir = ScratchDirectory::new("closed-embedding");
    let engine = Tier::Log.open(dir.path());
    engine
        .register_embedding_adapter("catalogue", model(2))
        .unwrap();
    engine.create_index("short", config(2)).unwrap();
    engine.insert("short", document("atlas"), None).unwrap();
    engine.close_index("short").unwrap();
    require_short_index(&engine);
    assert_eq!(engine.list_indexes()[0].state, IndexResidencyState::Closed);
    engine.insert("short", document("map"), None).unwrap();
    engine.shutdown().unwrap();

    let settings = NarsilConfig {
        durability: Some(DurabilityConfig {
            directory: Some(dir.path().to_path_buf()),
            ..Default::default()
        }),
        lifecycle: Some(IndexLifecycleConfig::default()),
        ..Default::default()
    };
    let error = Narsil::open_with(settings.clone(), |engine| {
        engine.register_embedding_adapter("catalogue", model(3))
    })
    .err()
    .unwrap();
    assert_eq!(error.code(), ErrorCode::EMBEDDING_DIMENSION_MISMATCH);
    let engine = Narsil::open(settings).unwrap();
    require_short_index(&engine);
    engine
        .register_embedding_adapter("catalogue", model(2))
        .unwrap();
    assert_eq!(engine.list_indexes()[0].state, IndexResidencyState::Closed);
    assert_eq!(engine.query("short", &query("atlas")).unwrap().count, 2);
    engine.close_index("short").unwrap();
    let source = Narsil::new();
    source
        .register_embedding_adapter("catalogue", model(3))
        .unwrap();
    source.create_index("long", config(3)).unwrap();
    let archive = support::portable::snapshot_of(&source, "long");
    engine.restore("short", &mut archive.as_slice()).unwrap();
    engine
        .register_embedding_adapter("catalogue", model(3))
        .unwrap();
    engine.close_index("short").unwrap();
    assert_eq!(
        engine
            .register_embedding_adapter("catalogue", model(4))
            .unwrap_err()
            .code(),
        ErrorCode::EMBEDDING_DIMENSION_MISMATCH
    );
    engine.drop_index("short").unwrap();
    engine
        .register_embedding_adapter("catalogue", model(4))
        .unwrap();
    engine.shutdown().unwrap();
}

#[test]
fn concurrent_registration_cannot_change_the_length_while_the_index_reopens() {
    let dir = ScratchDirectory::new("reopening-embedding");
    let engine = Tier::Log.open(dir.path());
    engine
        .register_embedding_adapter("catalogue", model(2))
        .unwrap();
    engine.create_index("short", config(2)).unwrap();
    engine.close_index("short").unwrap();
    std::thread::scope(|scope| {
        let reopening = scope.spawn(|| {
            for _ in 0..8 {
                engine.open_index("short").unwrap();
                engine.close_index("short").unwrap();
            }
        });
        while !reopening.is_finished() {
            require_short_index(&engine);
            std::thread::yield_now();
        }
    });
    require_short_index(&engine);
    engine.insert("short", document("atlas"), None).unwrap();
    engine.shutdown().unwrap();
}

struct ReopeningAdapter(std::sync::Weak<Narsil>);

impl EmbeddingAdapter for ReopeningAdapter {
    fn dimensions(&self) -> usize {
        self.0.upgrade().unwrap().open_index("short").unwrap();
        2
    }

    fn min_dimensions(&self) -> usize {
        2
    }

    fn embed(&self, input: &str, _: EmbeddingPurpose) -> Result<Vec<f32>, AdapterError> {
        Ok(vec![input.len() as f32, 1.0])
    }
}

impl Drop for ReopeningAdapter {
    fn drop(&mut self) {
        if let Some(engine) = self.0.upgrade() {
            engine.open_index("short").unwrap();
        }
    }
}

#[test]
fn adapter_callbacks_can_reopen_an_index_during_registration_and_replacement() {
    let (finished, outcome) = std::sync::mpsc::channel();
    let worker = std::thread::spawn(move || {
        let dir = ScratchDirectory::new("reentrant-registration");
        let engine = Arc::new(Tier::Log.open(dir.path()));
        engine
            .register_embedding_adapter("catalogue", model(2))
            .unwrap();
        engine.create_index("short", config(2)).unwrap();
        engine.close_index("short").unwrap();
        engine
            .register_embedding_adapter(
                "catalogue",
                Arc::new(ReopeningAdapter(Arc::downgrade(&engine))),
            )
            .unwrap();
        assert_eq!(engine.list_indexes()[0].state, IndexResidencyState::Open);
        let mut implicit = config(2);
        implicit.embedding.as_mut().unwrap().dimensions = None;
        engine.create_index("implicit", implicit).unwrap();
        engine.close_index("implicit").unwrap();
        let error = engine
            .register_embedding_adapter("catalogue", model(2))
            .unwrap_err();
        assert_eq!(error.code(), ErrorCode::EMBEDDING_DIMENSION_MISMATCH);
        engine.drop_index("implicit").unwrap();
        engine.close_index("short").unwrap();
        engine
            .register_embedding_adapter("catalogue", model(2))
            .unwrap();
        assert_eq!(engine.list_indexes()[0].state, IndexResidencyState::Open);
        engine.shutdown().unwrap();
        finished.send(()).unwrap();
    });
    outcome
        .recv_timeout(std::time::Duration::from_secs(10))
        .unwrap();
    worker.join().unwrap();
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
