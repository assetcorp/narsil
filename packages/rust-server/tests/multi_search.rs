mod search_support;
mod support;

use narsil::{IndexConfig, Narsil, Value};
use narsil_server::{BoxError, RequestContext, RequestDecision, RequestDenial, ServerOptions};
use search_support::{field, items, text};
use std::sync::Arc;
use support::{Call, RustServer, parsed, send};

#[tokio::test(flavor = "multi_thread")]
async fn multi_search_checks_every_index_before_lookup_and_keeps_each_hits_origin() {
    let engine = Narsil::new();
    for (index, pages) in [("journals", 320u32), ("books", 180u32)] {
        engine
            .create_index(
                index,
                IndexConfig::new(parsed(
                    r#"{"title":"string","year":"number","pages":"number"}"#,
                )),
            )
            .unwrap();
        engine
            .insert(
                index,
                [
                    ("title", Value::from("harbour lights")),
                    ("year", Value::from(2017u32)),
                    ("pages", Value::from(pages)),
                ]
                .into_iter()
                .collect(),
                Some("atlas"),
            )
            .unwrap();
    }
    let hook = |context: RequestContext| async move {
        Ok::<_, BoxError>(if context.path == "/indexes/private/search" {
            RequestDecision::Deny(RequestDenial {
                status: 403,
                code: "FORBIDDEN".into(),
                message: "Private collection".into(),
            })
        } else {
            RequestDecision::Allow
        })
    };
    let server = RustServer::start(
        engine,
        ServerOptions {
            on_request: Some(Arc::new(hook)),
            ..Default::default()
        },
    )
    .await;
    let post = |body: &'static str| {
        Call::new("POST", "/multi-search")
            .header("content-type", "application/json")
            .raw(body)
    };
    let denied = post(
        r#"{
        "mode":"merged",
        "searches":[{"index":"missing","query":{}},{"index":"private","query":{}}]
    }"#,
    );
    let denied = send(server.port, &denied).await;
    assert_eq!(denied.status, 403);
    assert_eq!(denied.error_code().as_deref(), Some("FORBIDDEN"));
    let duplicate = send(
        server.port,
        &post(r#"{"searches":[{"index":"private","in\u0064ex":"books","query":{}}]}"#),
    )
    .await;
    assert_eq!(duplicate.status, 400);
    assert_eq!(duplicate.error_code().as_deref(), Some("INVALID_JSON"));
    let independent = post(
        r#"{"searches":[
        {"index":"books","query":{"limit":"no"}},
        {"index":"books","query":{"term":"lights"}}
    ]}"#,
    );
    let independent = send(server.port, &independent).await;
    assert_eq!(independent.status, 200);
    let independent = independent.json();
    let results = items(field(&independent, "results"));
    assert_eq!(results.len(), 2);
    assert!(field(&results[0], "error").as_object().is_some());
    assert_eq!(
        field(field(&results[1], "result"), "count").as_f64(),
        Some(1.0)
    );
    let merged = post(
        r#"{
        "mode":"merged",
        "searches":[
            {"index":"journals","query":{"term":"lights"}},
            {"index":"books","query":{"term":"lights"}}
        ],
        "merge":{"group":{"fields":["year"],"maxPerGroup":2}}
    }"#,
    );
    let merged = send(server.port, &merged).await;
    assert_eq!(
        merged.status,
        200,
        "{}",
        String::from_utf8_lossy(&merged.body)
    );
    let merged = merged.json();
    let group = &items(field(&merged, "groups"))[0];
    for value in [&merged, group] {
        let origins = items(field(value, "hits"))
            .iter()
            .map(|hit| (text(field(hit, "index")), text(field(hit, "id"))))
            .collect::<Vec<_>>();
        assert_eq!(origins, [("books", "atlas"), ("journals", "atlas")]);
    }
    let sorted = post(
        r#"{
        "mode":"merged",
        "searches":[
            {"index":"journals","query":{"term":"lights"}},
            {"index":"books","query":{"term":"lights"}}
        ],
        "merge":{"sort":[{"field":"pages","direction":"desc"}]}
    }"#,
    );
    let sorted = send(server.port, &sorted).await;
    assert_eq!(sorted.status, 200);
    let sorted = sorted.json();
    let hits = items(field(&sorted, "hits"));
    assert_eq!(hits.len(), 2);
    assert_eq!(text(field(&hits[0], "index")), "journals");
    assert_eq!(text(field(&hits[1], "index")), "books");
    server.stop().await;
}
