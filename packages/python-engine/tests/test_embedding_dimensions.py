from typing import Any

import pytest

from narsil import Narsil, NarsilError


class Catalogue:
    dimensions = 3
    min_dimensions = 2

    def embed(self, text: str, purpose: str) -> list[float]:
        return [3.0, 4.0, float("inf") if text == "broken" else 12.0]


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
