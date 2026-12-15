use crate::data_node::{DataNode, Scratch, cluster_coordinator};
use crate::spread::titled;
use narsil::{
    AdapterError, AdapterSetting, EmbeddingAdapter, EmbeddingConfig, EmbeddingPurpose, IndexConfig,
    MergeOptions, MultiQuery, MultiSearchMode, QueryParams, Ranking, RerankAdapter, RerankConfig,
    SearchTarget, VectorQuery, parse_json,
};
use narsil_cluster::node::{ClusterMultiResult, CreateIndexOptions};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

#[derive(Default)]
struct Catalogue(AtomicUsize, Mutex<Option<Box<dyn FnOnce() + Send>>>);

impl EmbeddingAdapter for Catalogue {
    fn dimensions(&self) -> usize {
        4
    }

    fn min_dimensions(&self) -> usize {
        2
    }

    fn embed(&self, _: &str, purpose: EmbeddingPurpose) -> Result<Vec<f32>, AdapterError> {
        if purpose == EmbeddingPurpose::Query {
            self.0.fetch_add(1, Ordering::SeqCst);
            let replace = self.1.lock().unwrap().take();
            if let Some(replace) = replace {
                replace();
            }
        }
        Ok(vec![3., 4., 12., 9.])
    }
}

#[derive(Default)]
struct RankingModel(Mutex<Option<Box<dyn FnOnce() + Send>>>);

impl RerankAdapter for RankingModel {
    fn score(&self, _: &str, documents: &[String]) -> Result<Vec<f64>, AdapterError> {
        let replace = self.0.lock().unwrap().take();
        if let Some(replace) = replace {
            replace();
        }
        Ok(vec![1.0; documents.len()])
    }
}

fn index(length: u32) -> IndexConfig {
    IndexConfig {
        schema: parse_json(&format!(r#"{{"title":"string","v":"vector[{length}]"}}"#)).unwrap(),
        embedding: Some(EmbeddingConfig {
            adapter: Some(AdapterSetting::Named("catalogue".into())),
            fields: vec![("v".into(), vec!["title".into()])],
            dimensions: Some(length),
        }),
        return_vectors: Some(true),
        ..Default::default()
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_coordinator_embeds_once_across_partitions_and_reloads_the_length_after_recreation() {
    let Some(coordinator) = cluster_coordinator().await else {
        return;
    };
    let router = Arc::new(Catalogue::default());
    let data = Arc::new(Catalogue::default());
    let directory = Scratch::new();
    let reader = DataNode::start_configured(
        &coordinator,
        "reader",
        directory.path(),
        &["coordinator", "controller"],
        |config| {
            config
                .embedding_adapters
                .insert("catalogue".into(), router.clone());
        },
    )
    .await;
    let mut members = Vec::new();
    for id in ["east", "west"] {
        let directory = Scratch::new();
        let member =
            DataNode::start_configured(&coordinator, id, directory.path(), &["data"], |config| {
                config
                    .data
                    .as_mut()
                    .unwrap()
                    .embedding_adapters
                    .insert("catalogue".into(), data.clone());
            })
            .await;
        members.push((member, directory));
    }
    let reader = Arc::new(reader);
    let node = &reader.node;
    let ranking = Arc::new(RankingModel::default());
    node.register_rerank_adapter("catalogue", ranking.clone())
        .unwrap();
    let options = CreateIndexOptions {
        partition_count: Some(4),
        replication_factor: Some(0),
        ..Default::default()
    };
    let query = QueryParams {
        vector: Some(VectorQuery {
            field: "v".into(),
            text: Some("atlas".into()),
            similarity: Some(0.99),
            ..Default::default()
        }),
        ..Default::default()
    };
    assert_eq!(
        node.create_index("books", index(1), options.clone())
            .await
            .unwrap_err()
            .code(),
        "EMBEDDING_DIMENSION_MISMATCH"
    );
    let mut implicit = index(2);
    implicit.embedding.as_mut().unwrap().dimensions = None;
    assert_eq!(
        node.create_index("books", implicit, options.clone())
            .await
            .unwrap_err()
            .code(),
        "EMBEDDING_DIMENSION_MISMATCH"
    );
    for length in [2, 3] {
        node.create_index("books", index(length), options.clone())
            .await
            .unwrap();
        node.insert("books", titled("atlas"), Some("atlas"))
            .await
            .unwrap();
        let doc = node.get("books", "atlas").await.unwrap().unwrap();
        let expected = if length == 2 {
            vec![0.6f32, 0.8]
        } else {
            vec![3.0f32 / 13., 4. / 13., 12. / 13.]
        };
        assert_eq!(
            doc.get("v"),
            Some(&narsil::Value::Array(
                expected
                    .into_iter()
                    .map(|n| narsil::Value::Number(n.into()))
                    .collect()
            ))
        );
        let result = node.query("books", &query).await.unwrap();
        assert_eq!(result.hits[0].id, "atlas");
        assert_eq!(result.coverage.queried_partitions, 4);
        assert_eq!(router.0.swap(0, Ordering::SeqCst), 1);
        let target = SearchTarget {
            index: "books".into(),
            query: query.clone(),
            ..Default::default()
        };
        for mode in [MultiSearchMode::Independent, MultiSearchMode::Merged] {
            let merged = mode == MultiSearchMode::Merged;
            let request = MultiQuery {
                mode: Some(mode),
                searches: if merged {
                    vec![target.clone()]
                } else {
                    vec![target.clone(), target.clone()]
                },
                merge: merged.then(|| MergeOptions {
                    ranking: Some(Ranking::Rank),
                    ..Default::default()
                }),
            };
            match node.multi_query(&request).await.unwrap() {
                ClusterMultiResult::Independent(entries) => {
                    for entry in entries {
                        assert_eq!(entry.result.unwrap().hits[0].id, "atlas");
                    }
                }
                ClusterMultiResult::Merged(page) => assert_eq!(page.hits[0].hit.id, "atlas"),
            }
            assert_eq!(router.0.swap(0, Ordering::SeqCst), 1);
        }
        node.insert("books", titled("chart"), Some("chart"))
            .await
            .unwrap();
        let mut page = query.clone();
        page.limit = Some(1);
        let first = node.query("books", &page).await.unwrap();
        assert_eq!(first.hits[0].id, "atlas");
        page.search_after = Some(first.cursor.unwrap());
        let next = node.query("books", &page).await.unwrap();
        assert_eq!(next.hits[0].id, "chart");
        assert_eq!(node.preflight("books", &query).await.unwrap().count, 2);
        assert_eq!(router.0.swap(0, Ordering::SeqCst), 3);
        page.vector.as_mut().unwrap().text = Some("different".into());
        assert_eq!(
            node.query("books", &page).await.unwrap_err().code(),
            "SEARCH_INVALID_CURSOR"
        );
        router.0.store(0, Ordering::SeqCst);
        let replace = || -> Box<dyn FnOnce() + Send> {
            let runtime = tokio::runtime::Handle::current();
            let replacing = reader.clone();
            let recreate = options.clone();
            Box::new(move || {
                runtime.block_on(async {
                    tokio::time::timeout(std::time::Duration::from_secs(10), async {
                        replacing.node.drop_index("books").await.unwrap();
                        replacing
                            .node
                            .create_index("books", index(length), recreate)
                            .await
                            .unwrap();
                        replacing
                            .node
                            .insert("books", titled("replacement"), Some("replacement"))
                            .await
                            .unwrap();
                    })
                    .await
                    .unwrap();
                });
            })
        };
        *router.1.lock().unwrap() = Some(replace());
        let refusal = if length == 2 {
            node.query("books", &query).await.unwrap_err()
        } else {
            node.preflight("books", &query).await.unwrap_err()
        };
        assert_eq!(refusal.code(), "INDEX_NOT_FOUND", "{refusal:?}");
        assert_eq!(router.0.swap(0, Ordering::SeqCst), 1);
        *router.1.lock().unwrap() = Some(replace());
        let merged = MultiQuery {
            mode: Some(MultiSearchMode::Merged),
            searches: vec![target.clone()],
            merge: Some(MergeOptions {
                ranking: Some(Ranking::Rank),
                ..Default::default()
            }),
        };
        let Err(refusal) = node.multi_query(&merged).await else {
            panic!("a merged retry used the replacement")
        };
        assert_eq!(refusal.code(), "INDEX_NOT_FOUND", "{refusal:?}");
        assert_eq!(router.0.swap(0, Ordering::SeqCst), 1);
        *ranking.0.lock().unwrap() = Some(replace());
        let reranked = QueryParams {
            rerank: Some(RerankConfig {
                adapter: "catalogue".to_owned(),
                fields: vec!["title".to_owned()],
                query: Some("atlas".to_owned()),
                window: Some(1),
            }),
            ..query.clone()
        };
        let refusal = node.query("books", &reranked).await.unwrap_err();
        assert_eq!(refusal.code(), "INDEX_NOT_FOUND", "{refusal:?}");
        assert_eq!(router.0.swap(0, Ordering::SeqCst), 1);
        assert_eq!(data.0.load(Ordering::SeqCst), 0);
        node.drop_index("books").await.unwrap();
    }
    for (member, _directory) in members {
        member.stop().await;
    }
    Arc::into_inner(reader).unwrap().stop().await;
    coordinator.shutdown().await;
}
