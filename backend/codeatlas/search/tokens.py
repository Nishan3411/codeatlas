"""Identifier-aware tokenisation, used for both documents and queries."""

from __future__ import annotations

import re

_IDENT = re.compile(r"[^\W_][\w]*", re.UNICODE)
_PARTS = re.compile(r"[A-Z]+(?=[A-Z][a-z])|[A-Z]?[a-z]+|[A-Z]+|\d+|[^\W\d_]+")


def split_identifier(name: str) -> list[str]:
    """``getHTTPResponse_v2`` -> get, http, response, v, 2"""
    return [p.lower() for p in _PARTS.findall(name)]


def index_text(text: str, limit: int = 40_000) -> str:
    """Words for the full-text index: every part, plus the joined identifier.

    The joined form lets a query for ``load_user`` or ``loadUser`` prefer the
    exact identifier over text that merely has both words.
    """
    out: list[str] = []
    for match in _IDENT.finditer(text[:limit]):
        word = match.group()
        parts = split_identifier(word)
        out += parts
        if len(parts) > 1:
            out.append("".join(parts))
    return " ".join(out)


STOPWORDS = frozenset(
    "a an and are as at be by can code do does file find for from function get how i if in is it its me method my of on or "
    "our show that the their there this to used using was we what when where which who why will with you your class "
    "implemented implementation defined happens happen handled".split()
)


def query_terms(query: str) -> list[str]:
    """Distinct search terms, longest information first removed of filler words."""
    words = [m.group() for m in _IDENT.finditer(query)]
    out: dict[str, None] = {}
    for word in words:
        parts = split_identifier(word)
        if len(parts) > 1:  # an identifier typed on purpose: keep every part
            for p in (*parts, "".join(parts)):
                out[p] = None
        elif parts and parts[0] not in STOPWORDS:
            out[parts[0]] = None
    if not out:  # the query was nothing but filler, better to search it than to return nothing
        out = dict.fromkeys(w.lower() for w in words)
    return list(out)[:24]
