from __future__ import annotations

import asyncio
import threading
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import pytest

from narsil import AsyncNarsil, Narsil, NarsilError


def test_independent_pages_keep_the_order_of_hits_and_failures(engine: Narsil) -> None:
    engine.create_index("books", {"schema": {"title": "string:pattern", "edition": "number"}})
    for edition in (1, 2):
        engine.insert("books", {"title": "harbour", "edition": edition}, str(edition))
    query = {"term": "harbour", "limit": 1, "sort": {"edition": "asc"}, "document": False}
    first = engine.query("books", query)
    assert first["cursor"]
    target = {"index": "books", "query": {**query, "mode": None, "tolerance": None}}
    answer = engine.multi_query(
        {
            "mode": None,
            "merge": None,
            "searches": [
                target,
                {"index": "books", "query": {"document": {"include": 1}}},
                {"index": "missing", "query": {}},
                {"index": "books", "query": {**query, "searchAfter": first["cursor"]}},
                {"index": "books", "query": {"unknown": None}},
                {"index": "books", "query": {"filters": {"fields": {"title": {"in": {"harbour"}}}}}},
            ],
        }
    )
    assert "hits" not in answer
    page, invalid, missing, next_page, unknown, bad_filter = answer["results"]
    assert "error" not in page and "error" not in next_page
    assert page["index"] == next_page["index"] == "books"
    assert {**page["result"], "elapsed": first["elapsed"]} == first
    assert first["hits"][0]["id"] == "1"
    assert next_page["result"]["hits"] == [
        {"id": "2", "score": None, "document": {}, "scoreComponents": None, "highlights": None}
    ]
    assert next_page["result"]["cursor"] is None
    for entry, code in (
        (invalid, "SEARCH_INVALID_FIELD"),
        (missing, "INDEX_NOT_FOUND"),
        (unknown, "CONFIG_INVALID"),
        (bad_filter, "SEARCH_INVALID_FILTER"),
    ):
        assert "result" not in entry
        assert entry["error"]["code"] == code
        assert entry["error"]["message"]
    assert missing["index"] == "missing"


def test_invalid_requests_never_search_a_valid_target(engine: Narsil) -> None:
    searched: list[str] = []

    class Recorder:
        name = "recorder"

        def before_search(self, context: dict[str, Any]) -> None:
            searched.append(context["indexName"])

    engine.add_plugin(Recorder())
    engine.create_index("books", {"schema": {"title": "string"}})
    item = {"index": "books", "query": {"term": "harbour"}}
    requests: list[dict[str, Any]] = [
        {"searches": []},
        {"searches": [item] * 33},
        {"searches": [item, {"index": "books", "query": None}]},
        {"searches": [item, {"index": "../private", "query": {}}]},
        {"searches": [item, {**item, "weight": 0}]},
        {"searches": [item], "merge": {}},
        {"mode": "merged", "searches": [{**item, "query": {"limit": 0}}]},
        {"mode": "merged", "searches": [item], "merge": {"document": False}},
        {"mode": "merged", "searches": [item], "merge": {"ranking": "rank", "k": 1.5}},
        {"mode": "merged", "searches": [item], "merge": {"pinned": [{"docId": "1", "position": 0}]}},
    ]
    for request in requests:
        with pytest.raises(NarsilError) as caught:
            engine.multi_query(request)
        assert caught.value.code == "CONFIG_INVALID"
    assert searched == []
    accepted = engine.multi_query({"searches": [item] * 32})
    assert "hits" not in accepted
    assert len(accepted["results"]) == len(searched) == 32


def test_pins_move_only_the_requested_copy_and_groups_keep_both_sources(engine: Narsil) -> None:
    searches = []
    for index, field, weight in (("books", "genre", 2), ("films", "category", 1)):
        engine.create_index(index, {"schema": {"title": "string", field: "string"}})
        engine.insert(index, {"title": "harbour", field: "drama"}, "42")
        searches.append(
            {
                "index": index,
                "weight": weight,
                "fieldMap": {"kind": field},
                "query": {"term": "harbour", "document": {"include": [field], "vectors": None}},
            }
        )
    merge = {
        "ranking": "rank",
        "k": 1,
        "pinned": [{"index": "films", "docId": "42", "position": 0}],
        "facets": {"kind": {"limit": 1}},
        "group": {
            "fields": ["kind"],
            "maxPerGroup": 2,
            "reduce": {"initialValue": lambda: 0, "reducer": lambda n, doc, score: n + 1},
        },
    }
    page = engine.multi_query({"mode": "merged", "searches": searches, "merge": merge})
    assert "results" not in page
    assert [(hit["index"], hit["id"], hit["score"]) for hit in page["hits"]] == [
        ("films", "42", 0.0),
        ("books", "42", 1.0),
    ]
    assert page["facets"] == {"kind": {"values": {"drama": 2}, "count": 1, "errorBound": 0}}
    assert page["groups"] is not None
    (group,) = page["groups"]
    assert group["values"] == {"kind": "drama"}
    assert group["reduced"] == 2 and group["reducerError"] is None
    assert [(hit["index"], hit["document"]) for hit in group["hits"]] == [
        ("books", {"genre": "drama"}),
        ("films", {"category": "drama"}),
    ]
    counts = engine.multi_query({"mode": "merged", "searches": searches, "merge": {**merge, "limit": 0}})
    assert "results" not in counts
    assert counts["count"] == 2 and counts["hits"] == [] and counts["cursor"] is None
    assert counts["facets"] == page["facets"] and counts["groups"] == page["groups"]


def test_reranker_receives_one_window_of_visible_documents_before_projection(engine: Narsil) -> None:
    windows: list[tuple[str, list[str]]] = []

    class Visibility:
        name = "visibility"

        def before_search(self, context: dict[str, Any]) -> None:
            context["params"]["filters"] = {"fields": {"year": {"gte": 2000}}}

    class Editions:
        def score(self, query: str, documents: list[str]) -> list[float]:
            windows.append((query, documents))
            if documents == ["harbour original"]:
                engine.update("books", "new", {"title": "restricted replacement", "year": 1990})
            return [float(text.endswith("revised")) for text in documents]

    engine.add_plugin(Visibility())
    engine.register_rerank_adapter("editions", Editions())
    searches = []
    for index, field, edition in (("books", "title", "original"), ("films", "name", "revised")):
        engine.create_index(index, {"schema": {field: "string", "year": "number"}})
        engine.insert(index, {field: "harbour secret", "year": 1990}, "old")
        engine.insert(index, {field: f"harbour {edition}", "year": 2001}, "new")
        query = {"term": "harbour", "document": False, "fields": [field]}
        searches.append({"index": index, "query": query, "fieldMap": {"title": field}})
    merge = {
        "ranking": "rank",
        "rerank": {"adapter": "editions", "fields": ["title"], "window": 2, "query": None},
        "pinned": [{"index": "books", "docId": "old", "position": 0}],
        "limit": 1,
    }
    pinned = {"term": "harbour", "pinned": [{"docId": "old", "position": 0}]}
    independent = engine.multi_query({"searches": [{"index": "books", "query": pinned}]})
    assert "hits" not in independent
    (entry,) = independent["results"]
    assert "error" not in entry and entry["result"]["count"] == 1
    assert [hit["id"] for hit in entry["result"]["hits"]] == ["new"]
    empty = engine.multi_query({"mode": "merged", "searches": searches, "merge": {**merge, "limit": 0}})
    assert "results" not in empty and empty["count"] == 2 and empty["hits"] == []
    assert windows == []
    cursor = None
    for expected in ("books", "films"):
        order = {"sort": {"year": "desc"}, "limit": 1, "searchAfter": cursor}
        sorted_page = engine.multi_query({"mode": "merged", "searches": searches[::-1], "merge": order})
        assert "results" not in sorted_page
        (visible,) = sorted_page["hits"]
        assert (visible["index"], visible["id"]) == (expected, "new")
        cursor = sorted_page["cursor"]
        assert (cursor is None) == (expected == "films")
    page = engine.multi_query({"mode": "merged", "searches": searches, "merge": merge})
    assert windows == [("harbour", ["harbour original", "harbour revised"])]
    assert "results" not in page
    assert page["count"] == 2
    (hit,) = page["hits"]
    assert (hit["index"], hit["id"], hit["document"]) == ("films", "new", {})
    reranked = {**pinned, "rerank": merge["rerank"]}
    batch = engine.multi_query({"searches": [{"index": "books", "query": reranked}]})
    assert "hits" not in batch
    (after_write,) = batch["results"]
    assert "error" not in after_write
    (original,) = after_write["result"]["hits"]
    assert original["document"]["title"] == "harbour original"
    assert engine.query("books", pinned)["count"] == 0


def test_async_hybrid_pages_separate_equal_document_ids_in_a_shared_vector_space() -> None:
    async def search() -> None:
        async with await AsyncNarsil.open() as engine:
            searches = []
            for index, title, vector in (("products", "trail trail trail", [0, 1]), ("articles", "trail book", [1, 0])):
                await engine.create_index(index, {"schema": {"title": "string", "v": "vector[2]"}})
                await engine.insert(index, {"title": title, "v": vector}, "42")
                await engine.register_vector_space(index, "v", "catalogue")
                query = {"term": "trail", "vector": {"field": "v", "value": [1, 0], "text": None}}
                searches.append({"index": index, "query": query})
            cursor = None
            for expected in ("articles", "products"):
                merge = {"limit": 1, "hybrid": {"strategy": "rrf", "depth": 2}, "searchAfter": cursor}
                page = await engine.multi_query({"mode": "merged", "searches": searches, "merge": merge})
                assert "results" not in page
                assert page["count"] == 2 and page["countExact"]
                (hit,) = page["hits"]
                assert (hit["index"], hit["id"], hit["score"]) == (expected, "42", 1 / 61 + 1 / 62)
                cursor = page["cursor"]
                assert (cursor is None) == (expected == "products")

    asyncio.run(search())


def test_async_cancellation_stops_the_next_search_and_releases_capacity(caplog: pytest.LogCaptureFixture) -> None:
    release = threading.Event()
    calls: list[str] = []

    async def search(engine: AsyncNarsil) -> None:
        loop = asyncio.get_running_loop()
        loop.set_default_executor(ThreadPoolExecutor(max_workers=1))
        started = asyncio.Event()

        class Recorder:
            name = "recorder"

            def before_search(self, context: dict[str, Any]) -> None:
                calls.append(context["indexName"])
                loop.call_soon_threadsafe(started.set)
                assert release.wait(10)

        await engine.add_plugin(Recorder())
        await engine.create_index("books", {"schema": {"title": "string"}})
        request = {"searches": [{"index": "books", "query": {}}] * 2}
        tasks = [asyncio.create_task(engine.multi_query(request)) for _ in range(8)]
        try:
            await asyncio.wait_for(started.wait(), 10)
            with pytest.raises(NarsilError) as caught:
                await engine.multi_query(request)
            assert caught.value.code == "TOO_MANY_REQUESTS"
            for task in tasks:
                task.cancel()
            outcomes = await asyncio.gather(*tasks, return_exceptions=True)
            assert all(isinstance(outcome, asyncio.CancelledError) for outcome in outcomes)
        finally:
            release.set()
        await engine.list_indexes()
        assert calls == ["books"]
        await asyncio.gather(*(engine.multi_query(request) for _ in range(8)))
        assert calls == ["books"] * 17

    with Narsil() as engine:
        asyncio.run(search(AsyncNarsil(engine)))
        assert not [record for record in caplog.records if record.name == "asyncio" and record.exc_info]
