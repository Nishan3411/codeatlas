"""Syntax tree excerpts for the AST viewer."""

from __future__ import annotations

from tree_sitter import Node

from .lang import parse

MAX_NODES = 1500


def excerpt(source: bytes, path: str, *, start: int = 0, end: int | None = None, depth: int = 5) -> dict:
    """The smallest node covering [start, end) and its descendants to ``depth``.

    The viewer loads deeper levels on demand by asking for a child's byte
    range, so a large file never has to be serialised in one response.
    """
    root = parse(source, path).root_node
    end = len(source) if end is None else end
    node = (
        root
        if (start, end) == (0, len(source))
        else root.named_descendant_for_byte_range(start, max(start, end - 1)) or root
    )
    # Several nodes can share one range; the outermost has the most to show.
    while node.parent is not None and (node.parent.start_byte, node.parent.end_byte) == (
        node.start_byte,
        node.end_byte,
    ):
        node = node.parent
    budget = [MAX_NODES]
    return _to_dict(node, None, depth, budget)


def _to_dict(node: Node, field: str | None, depth: int, budget: list[int]) -> dict:
    budget[0] -= 1
    out = {
        "type": node.type,
        "field": field,
        "named": node.is_named,
        "error": node.type == "ERROR" or node.is_missing,
        "start": [node.start_point[0] + 1, node.start_point[1]],
        "end": [node.end_point[0] + 1, node.end_point[1]],
        "bytes": [node.start_byte, node.end_byte],
        "children": [],
        "more": 0,
    }
    if node.child_count == 0:
        out["text"] = (node.text or b"").decode("utf-8", "replace")[:120]
        return out
    # Punctuation is noise in a tree view, except inside a node that has nothing else.
    kids = [(i, c) for i, c in enumerate(node.children) if c.is_named or c.type == "ERROR"]
    if not kids:
        out["text"] = (node.text or b"").decode("utf-8", "replace")[:120]
        return out
    for n, (i, child) in enumerate(kids):
        if depth <= 1 or budget[0] <= 0:
            out["more"] = len(kids) - n
            break
        out["children"].append(_to_dict(child, node.field_name_for_child(i), depth - 1, budget))
    return out
