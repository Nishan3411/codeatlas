"""Embedding models behind one interface. All of them run locally on the CPU."""

from __future__ import annotations

import hashlib
import json
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

import numpy as np

from .tokens import split_identifier


class Embedder(Protocol):
    name: str

    def documents(self, texts: list[str]) -> np.ndarray: ...

    def query(self, text: str) -> np.ndarray: ...


class ModelMissing(Exception):
    """The weights are not on disk."""


@dataclass(frozen=True)
class ModelFile:
    name: str
    sha256: str


@dataclass(frozen=True)
class ModelSpec:
    repo: str
    revision: str  # pinned commit: a changed upstream cannot change the weights
    files: tuple[ModelFile, ...]

    def folder(self, models_dir: Path) -> Path:
        return models_dir / self.repo.replace("/", "--")

    def is_present(self, models_dir: Path) -> bool:
        return all((self.folder(models_dir) / f.name).is_file() for f in self.files)


MODELS: dict[str, ModelSpec] = {
    "static": ModelSpec(
        "minishlab/potion-code-16M",
        "1b0ff71095656b23306542bbad34a09109673720",
        (
            ModelFile("model.safetensors", "ca6159081a6e96cebe4ad878e5e8437bfccc761e8db16223370149cd2faa6c0b"),
            ModelFile("tokenizer.json", "8e84217af15e70e8127c855435fc3d8a4cd91d7bbe686f72e75f188118ec78ae"),
        ),
    ),
    "onnx": ModelSpec(
        "Xenova/bge-small-en-v1.5",
        "ea104dacec62c0de699686887e3f920caeb4f3e3",
        (
            ModelFile("onnx/model_quantized.onnx", "6c9c6101a956d62dfb5e7190c538226c0c5bb9cb27b651234b6df063ee7dbfe4"),
            ModelFile("tokenizer.json", "d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66"),
        ),
    ),
}


def _normalise(m: np.ndarray) -> np.ndarray:
    return m / np.maximum(np.linalg.norm(m, axis=-1, keepdims=True), 1e-9)


class StaticEmbedder:
    """Model2Vec inference: a weighted mean of per-token vectors.

    The distilled model is only a lookup table, so there is no neural network
    to run and thousands of functions are embedded per second.
    """

    def __init__(self, models_dir: Path):
        from safetensors.numpy import load_file
        from tokenizers import Tokenizer

        spec = MODELS["static"]
        if not spec.is_present(models_dir):
            raise ModelMissing("static")
        folder = spec.folder(models_dir)
        self.name = f"{spec.repo}@{spec.revision[:8]}"
        tensors = load_file(folder / "model.safetensors")
        self.table = tensors["embeddings"]
        self.weights = tensors["weights"].astype(np.float32)
        self.mapping = tensors["mapping"]
        self.tokenizer = Tokenizer.from_file(str(folder / "tokenizer.json"))
        self.tokenizer.no_padding()
        self.tokenizer.enable_truncation(512)
        self.unk = self.tokenizer.token_to_id(
            json.loads((folder / "tokenizer.json").read_text())["model"].get("unk_token") or "[UNK]"
        )

    def documents(self, texts: list[str]) -> np.ndarray:
        out = np.zeros((len(texts), self.table.shape[1]), np.float32)
        for start in range(0, len(texts), 256):
            batch = self.tokenizer.encode_batch(texts[start : start + 256], add_special_tokens=False)
            for i, enc in enumerate(batch, start):
                ids = np.asarray([t for t in enc.ids if t != self.unk], np.int64)
                if len(ids):
                    out[i] = (self.table[self.mapping[ids]] * self.weights[ids, None]).mean(axis=0)
        return _normalise(out)

    def query(self, text: str) -> np.ndarray:
        return self.documents([text])[0]


class OnnxEmbedder:
    """bge-small-en-v1.5, 8-bit quantised, on onnxruntime."""

    PREFIX = "Represent this sentence for searching relevant passages: "

    def __init__(self, models_dir: Path, threads: int = 4):
        try:
            import onnxruntime as ort
        except ImportError:
            raise ModelMissing("onnx (install requirements-onnx.txt)") from None
        from tokenizers import Tokenizer

        spec = MODELS["onnx"]
        if not spec.is_present(models_dir):
            raise ModelMissing("onnx")
        folder = spec.folder(models_dir)
        self.name = f"{spec.repo}@{spec.revision[:8]}"
        options = ort.SessionOptions()
        options.intra_op_num_threads = threads
        options.inter_op_num_threads = 1
        options.enable_cpu_mem_arena = False  # keeps peak memory close to one batch
        self.session = ort.InferenceSession(
            str(folder / "onnx/model_quantized.onnx"), options, providers=["CPUExecutionProvider"]
        )
        self.tokenizer = Tokenizer.from_file(str(folder / "tokenizer.json"))
        self.tokenizer.enable_truncation(192)
        self.tokenizer.enable_padding()

    def documents(self, texts: list[str]) -> np.ndarray:
        out = np.zeros((len(texts), 384), np.float32)
        order = sorted(range(len(texts)), key=lambda i: len(texts[i]))  # similar lengths, little padding
        for start in range(0, len(order), 32):
            idx = order[start : start + 32]
            enc = self.tokenizer.encode_batch([texts[i] for i in idx])
            ids = np.asarray([e.ids for e in enc], np.int64)
            feeds = {"input_ids": ids, "attention_mask": np.asarray([e.attention_mask for e in enc], np.int64)}
            feeds["token_type_ids"] = np.zeros_like(ids)
            out[idx] = self.session.run(None, feeds)[0][:, 0]
        return _normalise(out)

    def query(self, text: str) -> np.ndarray:
        return self.documents([self.PREFIX + text])[0]


class HashingEmbedder:
    """Hashed words and trigrams. Needs no download and knows no synonyms.

    It exists for the test suite and for air-gapped machines. It is a second
    lexical signal, not semantic search, and the UI says so.
    """

    name = "hashing-512"

    def documents(self, texts: list[str]) -> np.ndarray:
        out = np.zeros((len(texts), 512), np.float32)
        for i, text in enumerate(texts):
            for word in split_identifier(text):
                grams = [word] + [f"#{word}#"[j : j + 3] for j in range(len(word))]
                for g in grams:
                    h = int.from_bytes(hashlib.blake2b(g.encode(), digest_size=8).digest(), "little")
                    out[i, h % 512] += 1.0 if h >> 63 else -1.0
        return _normalise(out)

    def query(self, text: str) -> np.ndarray:
        return self.documents([text])[0]


EMBEDDERS: dict[str, Callable[[Path], Embedder]] = {
    "static": StaticEmbedder,
    "onnx": OnnxEmbedder,
    "hashing": lambda models_dir: HashingEmbedder(),
}


def load_embedder(kind: str, models_dir: Path) -> Embedder | None:
    """None means lexical search only, which is a supported mode."""
    if kind == "none":
        return None
    if kind not in EMBEDDERS:
        raise SystemExit(f"CODEATLAS_EMBEDDER must be one of: {', '.join(EMBEDDERS)}, none")
    try:
        return EMBEDDERS[kind](models_dir)
    except ModelMissing:
        return None


def download_model(kind: str, models_dir: Path, log: Callable[[str], None] = print) -> None:
    """Fetch the pinned files and refuse anything whose hash differs."""
    spec = MODELS[kind]
    folder = spec.folder(models_dir)
    for f in spec.files:
        target = folder / f.name
        if target.is_file() and hashlib.sha256(target.read_bytes()).hexdigest() == f.sha256:
            log(f"{f.name}: already present")
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        url = f"https://huggingface.co/{spec.repo}/resolve/{spec.revision}/{f.name}"
        log(f"downloading {url}")
        partial = target.with_name(target.name + ".part")
        digest = hashlib.sha256()
        request = urllib.request.Request(url, headers={"User-Agent": "codeatlas"})
        with urllib.request.urlopen(request, timeout=60) as response, open(partial, "wb") as out:
            while block := response.read(1 << 20):
                digest.update(block)
                out.write(block)
        if digest.hexdigest() != f.sha256:
            partial.unlink()
            raise SystemExit(f"{f.name}: checksum mismatch, download discarded")
        partial.replace(target)
