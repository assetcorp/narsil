from typing import Any

import pytest

from narsil import Narsil, NarsilError


class Catalogue:
    dimensions = 3
    min_dimensions = 2

    def embed(self, text: str, purpose: str) -> list[float]:
        return [3.0, 4.0, float("inf") if text == "broken" else 12.0]


class Coordinates:
    dimensions = 3
    min_dimensions = 2

    def embed(self, text: str, purpose: str) -> list[float]:
        return [float(value) for value in text.split(",")]

    def embed_batch(self, texts: list[str], purpose: str) -> list[list[float] | None]:
        if "unavailable" in texts:
            raise RuntimeError("The model is unavailable")
        return [None if text == "unknown" else self.embed(text, purpose) for text in texts]


def test_batch_keeps_valid_and_supplied_vectors_when_other_rows_fail(engine: Narsil, index_name: str) -> None:
    engine.create_index(
        index_name,
        {
            "schema": {"title": "string", "v": "vector[2]"},
            "embedding": {"adapter": Coordinates(), "fields": {"v": "title"}, "dimensions": 2},
            "returnVectors": True,
        },
    )
    batch = engine.insert_batch(
        index_name,
        [
            {"id": "zero", "title": "0,0,9"},
            {"id": "supplied", "v": [3.0, 4.0]},
            {"title": "unknown"},
            {"id": "short", "title": "3,4"},
            {"id": "broken", "title": "3,4,inf"},
            {"id": "valid", "title": "3,4,12"},
        ],
    )
    assert batch["succeeded"] == ["supplied", "valid"]
    assert [(entry["docId"], entry["error"].code) for entry in batch["failed"]] == [
        ("zero", "EMBEDDING_FAILED"),
        ("", "EMBEDDING_FAILED"),
        ("short", "EMBEDDING_DIMENSION_MISMATCH"),
        ("broken", "EMBEDDING_FAILED"),
    ]
    assert engine.count_documents(index_name) == 2
    assert engine.get(index_name, "supplied") == {"id": "supplied", "v": [3.0, 4.0]}
    assert engine.get(index_name, "valid") == {"id": "valid", "title": "3,4,12", "v": pytest.approx([0.6, 0.8])}


def test_failed_model_call_only_refuses_documents_sent_to_the_model(engine: Narsil, index_name: str) -> None:
    engine.create_index(
        index_name,
        {
            "schema": {"title": "string", "v": "vector[2]"},
            "embedding": {"adapter": Coordinates(), "fields": {"v": "title"}, "dimensions": 2},
            "returnVectors": True,
        },
    )
    batch = engine.insert_batch(
        index_name,
        [{"id": "missing"}, {"id": "supplied", "v": [3.0, 4.0]}, {"id": "text", "title": "unavailable"}],
    )
    assert batch["succeeded"] == ["supplied"]
    assert sorted((entry["docId"], entry["error"].code) for entry in batch["failed"]) == [
        ("missing", "EMBEDDING_NO_SOURCE"),
        ("text", "EMBEDDING_FAILED"),
    ]
    assert engine.get(index_name, "supplied") == {"id": "supplied", "v": [3.0, 4.0]}


def test_short_embeddings_preserve_supplied_values_and_check_the_full_response(index_name: str) -> None:
    config: dict[str, Any] = {
        "schema": {"title": "string", "v": "vector[2]"},
        "embedding": {"adapter": "catalogue", "fields": {"v": "title"}, "dimensions": 2},
        "returnVectors": True,
    }
    with Narsil({"embeddingAdapters": {"catalogue": Catalogue()}}) as engine:
        engine.create_index(index_name, config)
        engine.insert(index_name, {"title": "map"}, "map")
        engine.insert(index_name, {"title": "broken", "v": [-3.0, -4.0]}, "chart")
        assert engine.get(index_name, "map") == {"title": "map", "v": pytest.approx([0.6, 0.8])}
        assert engine.get(index_name, "chart") == {"title": "broken", "v": [-3.0, -4.0]}
        page = engine.query(index_name, {"vector": {"field": "v", "text": "map", "similarity": 0.99}})
        assert [hit["id"] for hit in page["hits"]] == ["map"]
        with pytest.raises(NarsilError) as failed:
            engine.query(index_name, {"vector": {"field": "v", "text": "broken"}})
        assert failed.value.code == "EMBEDDING_FAILED"
        config["embedding"]["dimensions"] = 2.5
        with pytest.raises(NarsilError) as invalid:
            engine.create_index("fractional", config)
        assert invalid.value.code == "EMBEDDING_CONFIG_INVALID"
