"""Shared machinery for the tree-sitter extractors."""

from __future__ import annotations

import re

from tree_sitter import Node

from .ir import UNKNOWN, Expr, FileFacts, Import, Ref, Symbol, root_name

_WS = re.compile(r"\s+")
MAX_DOC = 1200
MAX_SIGNATURE = 300


class Extractor:
    """Walks one syntax tree and fills a FileFacts.

    Subclasses implement ``visit_<node type>`` methods. A node with no visitor
    is simply descended into, so an unknown construct degrades to "its children
    are still analysed" rather than to an error.
    """

    lang = ""
    # Imported names and module-level symbols are always worth a "use" reference.
    # Go and Java can also name things from sibling files, without an import.
    package_scope = False

    def __init__(self, source: bytes, path: str):
        self.src = source
        self.path = path
        self.facts = FileFacts(lang=self.lang)
        self.scope = 0
        self._handlers: dict[str, object] = {}

    # -- entry point -----------------------------------------------------

    def run(self, root: Node) -> FileFacts:
        name = self.path.rsplit("/", 1)[-1]
        end = root.end_point[0] + 1
        self.facts.symbols.append(Symbol("module", name, name, -1, 1, max(end, 1), 1))
        self.facts.parse_errors = count_errors(root)
        self.enter_module(root)
        for child in root.children:
            self.visit(child)
        self._prune_uses()
        return self.facts

    def enter_module(self, root: Node) -> None:
        """Hook for module docstrings and hoisting."""

    # -- walking ---------------------------------------------------------

    def visit(self, node: Node) -> None:
        kind = node.type
        handler = self._handlers.get(kind)
        if handler is None:
            handler = getattr(self, "visit_" + kind, self.descend)
            self._handlers[kind] = handler
        handler(node)

    def descend(self, node: Node) -> None:
        for child in node.children:
            if child.is_named:
                self.visit(child)

    def visit_field(self, node: Node, name: str) -> None:
        child = node.child_by_field_name(name)
        if child is not None:
            self.visit(child)

    # -- building --------------------------------------------------------

    def add_symbol(self, kind: str, name: str, node: Node, name_node: Node | None = None, **kw) -> int:
        parent = self.scope
        psym = self.facts.symbols[parent]
        qual = name if psym.kind == "module" else f"{psym.qualname}.{name}"
        self.facts.symbols.append(
            Symbol(
                kind,
                name,
                qual,
                parent,
                node.start_point[0] + 1,
                node.end_point[0] + 1,
                (name_node or node).start_point[0] + 1,
                **kw,
            )
        )
        return len(self.facts.symbols) - 1

    def in_scope(self, idx: int, *nodes: Node | None) -> None:
        saved, self.scope = self.scope, idx
        try:
            for node in nodes:
                if node is not None:
                    self.visit(node)
        finally:
            self.scope = saved

    def bind(self, name: str, expr: Expr = UNKNOWN, scope: int | None = None) -> None:
        """Record that ``name`` is a local of the scope, with a possible value."""
        sym = self.facts.symbols[self.scope if scope is None else scope]
        exprs = sym.vars.setdefault(name, [])
        if expr not in exprs and len(exprs) < 4:
            exprs.append(expr)

    def bind_attribute(self, name: str, expr: Expr, cls: int) -> None:
        """Bind ``self.name`` on the class.

        The value is written in terms of the method's locals, which mean nothing
        at class level, so ``self.db = db`` with ``db: Database`` is stored as
        the declared type of the parameter.
        """
        self.bind(name, self._inline_local(expr), cls)

    def _inline_local(self, expr: Expr) -> Expr:
        if expr[0] == "a":
            return ["a", self._inline_local(expr[1]), expr[2]]
        if expr[0] == "c":
            return ["c", self._inline_local(expr[1])]
        if expr[0] == "n":
            local = self.facts.symbols[self.scope].vars.get(expr[1])
            if local is not None and self.facts.symbols[self.scope].kind != "module":
                return local[0] if len(local) == 1 else UNKNOWN
        return expr

    def ref(self, kind: str, expr: Expr, node: Node, scope: int | None = None, argc: int = -1) -> None:
        if expr[0] in ("x", "e"):
            return
        # A long call chain wraps over many lines; cite the line of the name
        # that is actually being referenced, which is where the node ends.
        self.facts.refs.append(Ref(self.scope if scope is None else scope, kind, expr, node.end_point[0] + 1, argc))

    def add_import(self, module: str, name: str | None, alias: str, node: Node, static: bool = False) -> None:
        self.facts.imports.append(Import(module, name, alias, node.start_point[0] + 1, static))

    def class_scope(self) -> int | None:
        """Nearest enclosing class-like symbol."""
        idx = self.scope
        while idx > 0:
            sym = self.facts.symbols[idx]
            if sym.kind in ("class", "interface", "enum", "object"):
                return idx
            idx = sym.parent
        return None

    def _prune_uses(self) -> None:
        """Keep a "use" only when its root could name something non-local."""
        syms = self.facts.symbols
        known = {i.alias for i in self.facts.imports} | {s.name for s in syms if s.parent == 0}
        wild = any(i.name == "*" for i in self.facts.imports)
        seen: set[tuple] = set()
        kept = []
        for r in self.facts.refs:
            if r.kind == "use":
                root = root_name(r.expr)
                if root is not None and root not in known and not wild and not self.package_scope:
                    continue
                key = (r.scope, str(r.expr))
                if key in seen:
                    continue
                seen.add(key)
            kept.append(r)
        self.facts.refs = kept

    # -- text helpers ----------------------------------------------------

    def text(self, node: Node | None) -> str:
        if node is None:
            return ""
        return self.src[node.start_byte : node.end_byte].decode("utf-8", "replace")

    def signature(self, node: Node, body: Node | None) -> str:
        end = body.start_byte if body is not None else node.end_byte
        raw = self.src[node.start_byte : min(end, node.start_byte + 2000)].decode("utf-8", "replace")
        sig = _WS.sub(" ", raw).strip().rstrip("{").strip()
        return sig if len(sig) <= MAX_SIGNATURE else sig[: MAX_SIGNATURE - 3] + "..."

    def leading_comment(self, node: Node) -> str:
        """Comment block that ends on the line directly above ``node``."""
        parts: list[str] = []
        line = node.start_point[0]
        prev = node.prev_sibling
        while prev is not None and prev.type in ("comment", "line_comment", "block_comment"):
            if prev.end_point[0] < line - 1:
                break
            # A trailing comment belongs to the statement it follows.
            before = prev.prev_sibling
            if before is not None and before.end_point[0] == prev.start_point[0]:
                break
            parts.append(self.text(prev))
            line = prev.start_point[0]
            prev = prev.prev_sibling
        return clean_comment("\n".join(reversed(parts)))


def clean_comment(raw: str) -> str:
    lines = []
    for line in raw.splitlines():
        line = line.strip()
        line = re.sub(r"^(/\*\*?|//+|\*/|\*)\s?", "", line)
        line = re.sub(r"\s*\*/$", "", line)
        lines.append(line)
    return "\n".join(lines).strip()[:MAX_DOC]


def count_errors(root: Node) -> int:
    if not root.has_error:
        return 0
    count, stack = 0, [root]
    while stack:
        node = stack.pop()
        if node.type == "ERROR" or node.is_missing:
            count += 1
            continue
        if node.has_error:
            stack.extend(node.children)
    return count
