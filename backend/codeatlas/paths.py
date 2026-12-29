"""Path conventions shared by the indexer, the resolver and impact analysis."""

from __future__ import annotations

import re

_TEST = re.compile(
    r"(^|/)(tests?|__tests__|testing|spec|e2e|cypress)/"
    r"|(^|/)(test_[^/]+|conftest)\.pyi?$"
    r"|_test\.(py|go)$"
    r"|\.(test|spec|cy)\.[cm]?[jt]sx?$"
    r"|(^|/)src/test/"
    r"|(Test|Tests|IT)\.java$"
)


def is_test_path(path: str) -> bool:
    return _TEST.search(path) is not None
