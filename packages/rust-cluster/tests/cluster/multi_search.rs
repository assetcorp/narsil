use narsil::{
    Map, MergeOptions, MultiQuery, MultiSearchMode, QueryParams, Ranking, SearchTarget,
    SortDirection, SortField, Value, parse_plain_json,
};
use narsil_cluster::coordinator::etcd::EtcdCoordinatorConfig;
use narsil_cluster::node::ClusterMultiResult;

use crate::data_node::{DataNode, Scratch, coordinator_at, etcd_endpoint, unique_key_prefix};
use crate::ledger::start_controller;
use crate::spread::titled;
use crate::typescript_node::{TypescriptNode, fields};

async fn resume(reader: &mut TypescriptNode, cursor: &str) -> ((String, String), String) {
    let request = parse_plain_json(&format!(
        r#"{{
            "mode":"merged",
            "searches":[
                {{"index":"journals","query":{{"term":"harbour","includeScoreComponents":true}}}},
                {{"index":"books","query":{{"term":"harbour","includeScoreComponents":true}}}}
            ],
            "merge":{{"limit":1,"searchAfter":"{cursor}"}}
        }}"#
    ))
    .unwrap();
    let result = reader
        .call("multiQuery", fields([("request", request)]))
        .await
        .value();
    let result = result.as_object().unwrap();
    let Some(Value::Array(hits)) = result.get("hits") else {
        panic!()
    };
    assert_eq!(hits.len(), 1);
    let next = hits[0].as_object().unwrap();
    let hit = (
        next.get("id").and_then(Value::as_str).unwrap().to_owned(),
        next.get("index")
            .and_then(Value::as_str)
            .unwrap()
            .to_owned(),
    );
    (
        hit,
        result
            .get("cursor")
            .and_then(Value::as_str)
            .unwrap()
            .to_owned(),
    )
}

#[tokio::test(flavor = "multi_thread")]
async fn a_coordinator_pages_equal_ids_across_partitioned_indexes() {
    let Some(endpoint) = etcd_endpoint() else {
        return;
    };
    let key_prefix = unique_key_prefix();
    let ttl = EtcdCoordinatorConfig::default().node_heartbeat_ttl_seconds;
    let coordinator = coordinator_at(endpoint.clone(), key_prefix.clone(), ttl).await;
    let controller_dir = Scratch::new();
    let controller = start_controller(&coordinator, &controller_dir).await;
    let dir = Scratch::new();
    let data = DataNode::start(&coordinator, "archive-east", dir.path()).await;
    let mut reader =
        TypescriptNode::start(&endpoint, &key_prefix, "archive-west", "coordinator,data").await;
    let node = &controller.node;
    let mut request = MultiQuery {
        mode: Some(MultiSearchMode::Merged),
        ..Default::default()
    };
    for index in ["journals", "books"] {
        let schema = Value::Object(fields([("title", Value::from("string:sortable"))]));
        reader
            .create_index_with_schema(index, 2, 0, schema, Map::new())
            .await;
        for id in ["atlas", "chart"] {
            node.insert(index, titled("harbour lights"), Some(id))
                .await
                .unwrap();
        }
        request.searches.push(SearchTarget {
            index: index.to_owned(),
            query: QueryParams {
                term: Some("harbour".into()),
                include_score_components: Some(true),
                ..Default::default()
            },
            ..Default::default()
        });
    }
    request.merge = Some(MergeOptions {
        limit: Some(1),
        ..Default::default()
    });
    let mut seen = Vec::new();
    for step in 0..3 {
        let ClusterMultiResult::Merged(page) = node.multi_query(&request).await.unwrap() else {
            panic!()
        };
        assert_eq!(page.count, 4);
        assert!(page.count_exact);
        assert_eq!(page.coverage.queried_partitions, 4);
        assert_eq!(page.hits.len(), 1);
        let hit = &page.hits[0];
        assert!(hit.hit.score_components.is_some());
        seen.push((hit.hit.id.clone(), hit.index.clone()));
        request.merge.as_mut().unwrap().search_after = if step == 0 {
            let (next, cursor) = resume(&mut reader, page.cursor.as_deref().unwrap()).await;
            seen.push(next);
            Some(cursor)
        } else {
            page.cursor
        };
    }
    assert_eq!(
        seen,
        [
            ("atlas".into(), "books".into()),
            ("atlas".into(), "journals".into()),
            ("chart".into(), "books".into()),
            ("chart".into(), "journals".into())
        ]
    );
    request.merge = Some(MergeOptions {
        ranking: Some(Ranking::Rank),
        ..Default::default()
    });
    request.searches[0].weight = Some(2.0);
    let ClusterMultiResult::Merged(page) = node.multi_query(&request).await.unwrap() else {
        panic!()
    };
    assert_eq!(
        page.hits
            .iter()
            .map(|h| h.index.as_str())
            .collect::<Vec<_>>(),
        ["journals", "journals", "books", "books"]
    );
    node.insert("books", titled("harbour lights"), Some("folio"))
        .await
        .unwrap();
    request.merge = Some(MergeOptions {
        ranking: Some(Ranking::Rank),
        limit: Some(0),
        group: Some(narsil::GroupConfig {
            fields: vec!["title".into()],
            max_per_group: Some(5),
            ..Default::default()
        }),
        ..Default::default()
    });
    let ClusterMultiResult::Merged(page) = node.multi_query(&request).await.unwrap() else {
        panic!()
    };
    assert!(page.hits.is_empty());
    let groups = page.groups.unwrap();
    assert_eq!(groups.len(), 1);
    assert_eq!(groups[0].hits.len(), 5);
    let last = &groups[0].hits[4];
    assert_eq!(
        (&*last.index, &*last.hit.id, last.hit.score),
        ("books", "folio", Some(1.0 / 63.0))
    );
    node.insert("journals", titled("harbour wall"), Some("folio"))
        .await
        .unwrap();
    request.searches[0].weight = None;
    request.merge = Some(MergeOptions {
        sort: Some(vec![SortField {
            field: "title".into(),
            direction: SortDirection::Desc,
            mode: None,
        }]),
        limit: Some(1),
        ..Default::default()
    });
    for expected in [("journals", "folio"), ("books", "atlas")] {
        let ClusterMultiResult::Merged(page) = node.multi_query(&request).await.unwrap() else {
            panic!()
        };
        assert_eq!(page.hits.len(), 1);
        let hit = &page.hits[0];
        assert_eq!((&*hit.index, &*hit.hit.id), expected);
        request.merge.as_mut().unwrap().search_after = page.cursor;
    }
    reader.shutdown().await;
    data.stop().await;
    controller.stop().await;
    coordinator.shutdown().await;
}
