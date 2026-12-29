import json

import numpy as np
import pytest

from codeatlas.search.embed import MODELS, HashingEmbedder, StaticEmbedder, load_embedder
from codeatlas.search.engine import SearchEngine
from codeatlas.search.tokens import index_text, query_terms, split_identifier


def test_split_identifier():
    assert split_identifier("getHTTPResponse_v2") == ["get", "http", "response", "v", "2"]
    assert split_identifier("load_user") == split_identifier("loadUser")


def test_index_text_keeps_the_joined_identifier():
    assert index_text("def loadUser(x)") == "def load user loaduser x"


def test_query_terms_drop_filler_but_never_everything():
    assert query_terms("where is the user password checked") == ["user", "password", "checked"]
    assert query_terms("what is this")


@pytest.fixture
def engine(tmp_path):
    return SearchEngine("hashing", tmp_path)


def names(repo, hits):
    symbols = repo.symbols([h.symbol_id for h in hits])
    return [symbols[h.symbol_id]["qualname"] for h in hits]


@pytest.mark.parametrize("mode", ["lexical", "semantic", "hybrid"])
def test_identifier_styles_find_the_same_symbol(shop, engine, mode):
    for query in ("hash_password", "hashPassword", "hash password"):
        assert names(shop, engine.search(shop, "k", query, mode=mode))[0] == "hash_password"


@pytest.mark.parametrize(
    "query", ['"', "a AND", "NEAR(", "col:x", "*", "'; DROP TABLE files; --", "user OR", "日本語", "-x"]
)
def test_query_syntax_is_inert(shop, engine, query):
    engine.search(shop, "k", query)
    assert shop.files()


def test_test_code_is_ranked_lower_or_removed_on_request(shop, engine):
    def ranking(flag):
        hits = engine.search(shop, "k", "login", tests=flag, limit=50)
        symbols = shop.symbols([h.symbol_id for h in hits])
        return [symbols[h.symbol_id]["is_test"] for h in hits]

    assert not any(ranking(False))
    assert any(ranking(None)) and any(ranking(True))
    assert ranking(None).index(True) >= ranking(True).index(True)


def test_search_without_model_weights_is_lexical(shop, tmp_path):
    engine = SearchEngine("static", tmp_path / "nothing")
    assert engine.embedder is None and load_embedder("none", tmp_path) is None
    assert names(shop, engine.search(shop, "k", "hash password"))[0] == "hash_password"


def test_vectors_of_another_model_are_not_compared(shop, tmp_path):
    engine = SearchEngine("hashing", tmp_path)
    engine.embedder.name = "something-else"
    assert engine.semantic(shop, "k", "login") == []


def test_reindex_invalidates_the_vector_cache(workspace, engine):
    workspace.index({"a.py": "def apple_pie(): ...\n"})
    assert names(workspace.open(), engine.search(r := workspace.open(), "k", "apple pie", mode="semantic")) and r
    workspace.index({"a.py": "def cherry_cake(): ...\n"})
    repo = workspace.open()
    assert "cherry_cake" in names(repo, engine.search(repo, "k", "cherry cake", mode="semantic"))


def test_static_embedder_arithmetic(tmp_path):
    """Checked by hand on a three-word model: weighted mean of token vectors, unknown words ignored."""
    from safetensors.numpy import save_file
    from tokenizers import Tokenizer, models, pre_tokenizers

    folder = MODELS["static"].folder(tmp_path)
    folder.mkdir(parents=True)
    tok = Tokenizer(models.WordLevel({"[UNK]": 0, "red": 1, "blue": 2}, unk_token="[UNK]"))
    tok.pre_tokenizer = pre_tokenizers.Whitespace()
    tok.save(str(folder / "tokenizer.json"))
    save_file(
        {
            "embeddings": np.array([[0, 0], [1, 0], [0, 1]], np.float32),
            "weights": np.array([1, 3, 4], np.float64),
            "mapping": np.array([0, 1, 2], np.int64),
        },
        folder / "model.safetensors",
    )
    vectors = StaticEmbedder(tmp_path).documents(["red blue", "red zzz", "zzz"])
    assert np.allclose(vectors, [[0.6, 0.8], [1, 0], [0, 0]])


def test_model_files_are_pinned():
    for spec in MODELS.values():
        assert len(spec.revision) == 40 and all(len(f.sha256) == 64 for f in spec.files)
    assert json.dumps(HashingEmbedder().query("a").shape) == "[512]"
