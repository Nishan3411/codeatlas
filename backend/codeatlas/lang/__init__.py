"""Language registry: file extension -> grammar and extractor."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from functools import lru_cache

import tree_sitter_go
import tree_sitter_java
import tree_sitter_javascript
import tree_sitter_python
import tree_sitter_typescript
from tree_sitter import Language, Parser, Tree

from .base import Extractor
from .golang import GoExtractor
from .ir import FileFacts
from .java import JavaExtractor
from .javascript import JavaScriptExtractor, TypeScriptExtractor
from .python import PythonExtractor


@dataclass(frozen=True)
class LanguageSpec:
    name: str
    grammar: Callable[[], object]
    extractor: type[Extractor]


_PY = LanguageSpec("python", tree_sitter_python.language, PythonExtractor)
_JS = LanguageSpec("javascript", tree_sitter_javascript.language, JavaScriptExtractor)
_TS = LanguageSpec("typescript", tree_sitter_typescript.language_typescript, TypeScriptExtractor)
_TSX = LanguageSpec("tsx", tree_sitter_typescript.language_tsx, TypeScriptExtractor)
_GO = LanguageSpec("go", tree_sitter_go.language, GoExtractor)
_JAVA = LanguageSpec("java", tree_sitter_java.language, JavaExtractor)

EXTENSIONS: dict[str, LanguageSpec] = {
    ".py": _PY,
    ".pyi": _PY,
    ".js": _JS,
    ".jsx": _JS,
    ".mjs": _JS,
    ".cjs": _JS,
    ".ts": _TS,
    ".mts": _TS,
    ".cts": _TS,
    ".tsx": _TSX,
    ".go": _GO,
    ".java": _JAVA,
}


def spec_for(path: str) -> LanguageSpec | None:
    dot = path.rfind(".")
    return EXTENSIONS.get(path[dot:].lower()) if dot > path.rfind("/") else None


def family_of(lang: str) -> str:
    """Languages in one family can call each other."""
    return "js" if lang in ("javascript", "typescript", "tsx") else lang


@lru_cache(maxsize=16)
def _language(name: str) -> Language:
    spec = next(s for s in EXTENSIONS.values() if s.name == name)
    return Language(spec.grammar())


def parse(source: bytes, path: str) -> Tree:
    spec = spec_for(path)
    if spec is None:
        raise ValueError(f"unsupported file type: {path}")
    return Parser(_language(spec.name)).parse(source)


def extract(source: bytes, path: str) -> FileFacts:
    spec = spec_for(path)
    if spec is None:
        raise ValueError(f"unsupported file type: {path}")
    facts = spec.extractor(source, path).run(parse(source, path).root_node)
    facts.lang = spec.name
    return facts
