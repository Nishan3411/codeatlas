from __future__ import annotations

from tree_sitter import Node

from .base import Extractor
from .ir import BUILTIN, SELF, UNKNOWN, Expr

LITERALS = {
    "interpreted_string_literal",
    "raw_string_literal",
    "int_literal",
    "float_literal",
    "rune_literal",
    "true",
    "false",
}


class GoExtractor(Extractor):
    lang = "go"
    package_scope = True

    # -- expressions -----------------------------------------------------

    def expr(self, node: Node | None) -> Expr:
        if node is None:
            return UNKNOWN
        kind = node.type
        if kind in ("identifier", "type_identifier", "package_identifier", "field_identifier"):
            name = self.text(node)
            return ["n" if self._is_local(name) else "o", name]
        if kind == "selector_expression":
            return ["a", self.expr(node.child_by_field_name("operand")), self.text(node.child_by_field_name("field"))]
        if kind == "qualified_type":
            package = self.text(node.child_by_field_name("package"))
            return ["a", ["n", package], self.text(node.child_by_field_name("name"))]
        if kind == "call_expression":
            func = node.child_by_field_name("function")
            if self.text(func) == "new":  # new(T)
                args = node.child_by_field_name("arguments")
                if args is not None and args.named_child_count:
                    return ["t", self.text(args.named_children[0])]
            return ["c", self.expr(func)]
        if kind == "composite_literal":
            type_node = node.child_by_field_name("type")
            return ["t", self.text(type_node)] if type_node is not None else UNKNOWN
        if kind == "unary_expression":
            return self.expr(node.child_by_field_name("operand"))
        if kind == "type_assertion_expression":
            return ["t", self.text(node.child_by_field_name("type"))]
        if kind in ("generic_type", "type_instantiation_expression"):
            return self.expr(node.child_by_field_name("type") or node.named_children[0])
        if kind == "pointer_type" or (kind == "parenthesized_expression" and node.named_child_count == 1):
            return self.expr(node.named_children[0])
        if kind in LITERALS:
            return BUILTIN
        return UNKNOWN

    # -- declarations ----------------------------------------------------

    def visit_package_clause(self, node: Node) -> None:
        self.facts.package = self.text(node.named_children[0])
        self.facts.symbols[0].doc = self.leading_comment(node)

    def visit_import_spec(self, node: Node) -> None:
        path = self.text(node.child_by_field_name("path")).strip('"`')
        name_node = node.child_by_field_name("name")
        parts = path.split("/")
        base = parts[-1]
        if len(parts) > 1 and base[:1] == "v" and base[1:].isdigit():
            base = parts[-2]  # github.com/x/y/v2 is package y
        alias = self.text(name_node) if name_node is not None else base
        if alias == ".":
            self.add_import(path, "*", "", node)
        else:
            self.add_import(path, None, "" if alias == "_" else alias, node)

    def _exported(self, name: str) -> bool:
        return name[:1].isupper()

    def _callable(self, kind: str, node: Node, owner: str = "", receiver: str = "") -> int:
        name_node, body = node.child_by_field_name("name"), node.child_by_field_name("body")
        name = self.text(name_node)
        idx = self.add_symbol(
            kind,
            name,
            node,
            name_node,
            signature=self.signature(node, body),
            doc=self.leading_comment(node),
            exported=self._exported(name),
            owner=owner,
        )
        sym = self.facts.symbols[idx]
        if owner:
            sym.qualname = f"{owner}.{name}"
        if receiver:
            self.bind(receiver, SELF, idx)
        result = node.child_by_field_name("result")
        if result is not None:
            typed = result
            if result.type == "parameter_list":  # (T, error): the first result is tracked
                first = result.named_children[0] if result.named_child_count else None
                typed = first.child_by_field_name("type") if first is not None else None
            sym.returns = self.text(typed)[:200] if typed is not None else None
            self.in_scope(idx, result)
        self._parameters(node.child_by_field_name("parameters"), idx)
        self.in_scope(idx, body)
        return idx

    def _parameters(self, params: Node | None, idx: int, count: bool = True) -> None:
        arity = 0
        for p in params.named_children if params is not None else []:
            if p.type not in ("parameter_declaration", "variadic_parameter_declaration"):
                continue
            type_node = p.child_by_field_name("type")
            names = p.children_by_field_name("name")
            arity += max(len(names), 1)
            variadic = p.type == "variadic_parameter_declaration"
            for n in names:
                self.bind(self.text(n), UNKNOWN if variadic else ["t", self.text(type_node)[:200]], idx)
            self.in_scope(idx, type_node)
        if count:
            self.facts.symbols[idx].arity = arity

    def visit_function_declaration(self, node: Node) -> None:
        self._callable("function", node)

    def visit_method_declaration(self, node: Node) -> None:
        receiver = node.child_by_field_name("receiver")
        items = receiver.named_children if receiver is not None else []
        decl = next((c for c in items if c.type == "parameter_declaration"), None)
        expr = self.expr(decl.child_by_field_name("type")) if decl is not None else UNKNOWN
        name = decl.child_by_field_name("name") if decl is not None else None
        self._callable("method", node, expr[1] if expr[0] in ("n", "o") else "", self.text(name))

    def visit_type_declaration(self, node: Node) -> None:
        specs = [s for s in node.named_children if s.type in ("type_spec", "type_alias")]
        for spec in specs:
            name_node, type_node = spec.child_by_field_name("name"), spec.child_by_field_name("type")
            name = self.text(name_node)
            outer = node if len(specs) == 1 else spec
            kind = {"struct_type": "class", "interface_type": "interface"}.get(
                type_node.type if type_node else "", "type"
            )
            shape = {"class": "struct", "interface": "interface"}.get(kind) or self.text(type_node)[:200]
            idx = self.add_symbol(
                kind,
                name,
                outer,
                name_node,
                signature=f"type {name} {shape}",
                doc=self.leading_comment(outer),
                exported=self._exported(name),
            )
            if kind == "class":
                self._struct(type_node, idx)
            elif kind == "interface":
                self._interface(type_node, idx)
            else:
                self.in_scope(idx, type_node)

    def _struct(self, node: Node, idx: int) -> None:
        fields = next((c for c in node.named_children if c.type == "field_declaration_list"), None)
        for f in fields.named_children if fields is not None else []:
            if f.type != "field_declaration":
                continue
            type_node = f.child_by_field_name("type")
            names = f.children_by_field_name("name")
            if names:
                for n in names:
                    self.bind(self.text(n), ["t", self.text(type_node)[:200]], idx)
                self.in_scope(idx, type_node)
                continue
            expr = self.expr(type_node)  # embedded: promoted methods behave like inheritance
            if expr[0] != "x":
                self.facts.symbols[idx].bases.append(expr)
                self.ref("inherit", expr, type_node, idx)
                self.bind(expr[-1], ["t", self.text(type_node)], idx)

    def _interface(self, node: Node, idx: int) -> None:
        for m in node.named_children:
            if m.type == "method_elem":
                saved, self.scope = self.scope, idx
                self._callable("method", m)
                self.scope = saved
            elif m.type == "type_elem" and m.named_child_count == 1:
                expr = self.expr(m.named_children[0])
                if expr[0] != "x":
                    self.facts.symbols[idx].bases.append(expr)
                    self.ref("inherit", expr, m, idx)

    def _is_local(self, name: str) -> bool:
        """Declared so far in the enclosing functions. In ``store := store.New()`` the right-hand side is the package."""
        idx = self.scope
        while idx > 0:
            sym = self.facts.symbols[idx]
            if name in sym.vars:
                return True
            idx = sym.parent
        return False

    # -- variables -------------------------------------------------------

    def _bind_values(self, names: list[Node], values: list[Node], declared: Node | None = None) -> None:
        for i, n in enumerate(names):
            if n.type != "identifier":
                continue
            if declared is not None:
                value: Expr = ["t", self.text(declared)[:200]]
            elif len(values) == len(names):
                value = self.expr(values[i])
            else:  # x, err := f(): only the first result is tracked
                value = self.expr(values[0]) if values and i == 0 else UNKNOWN
            self.bind(self.text(n), value)

    def visit_short_var_declaration(self, node: Node) -> None:
        left, right = node.child_by_field_name("left"), node.child_by_field_name("right")
        if right is not None:
            self.visit(right)  # before binding: the new names are not in scope on the right
        self._bind_values(left.named_children, right.named_children if right is not None else [])

    def _spec(self, node: Node) -> None:
        names = node.children_by_field_name("name")
        value, type_node = node.child_by_field_name("value"), node.child_by_field_name("type")
        owner = self.scope
        if self.facts.symbols[self.scope].kind == "module":
            for n in names:
                name = self.text(n)
                if name == "_":
                    continue
                owner = self.add_symbol(
                    "variable",
                    name,
                    node,
                    n,
                    signature=self.signature(node, None),
                    doc=self.leading_comment(node),
                    exported=self._exported(name),
                )
        self.in_scope(owner, type_node, value)
        self._bind_values(names, value.named_children if value is not None else [], type_node)

    visit_var_spec = visit_const_spec = _spec

    def visit_range_clause(self, node: Node) -> None:
        self.visit_field(node, "right")
        left = node.child_by_field_name("left")
        for n in left.named_children if left is not None else []:
            self.bind(self.text(n))

    def visit_type_switch_statement(self, node: Node) -> None:
        alias = node.child_by_field_name("alias")
        for n in alias.named_children if alias is not None else []:
            self.bind(self.text(n))
        for child in node.named_children:
            if child != alias:
                self.visit(child)

    def visit_func_literal(self, node: Node) -> None:
        self._parameters(node.child_by_field_name("parameters"), self.scope, count=False)
        self.visit_field(node, "body")

    # -- references ------------------------------------------------------

    def visit_call_expression(self, node: Node) -> None:
        func, args = node.child_by_field_name("function"), node.child_by_field_name("arguments")
        expr = self.expr(func)
        if expr[0] in ("n", "o", "a"):
            self.ref("call", expr, func, argc=args.named_child_count if args is not None else -1)
            self._visit_receiver(func)
        elif func is not None:
            self.visit(func)
        if args is not None:
            self.visit(args)

    def _visit_receiver(self, func: Node) -> None:
        node = func
        while node is not None and node.type == "selector_expression":
            node = node.child_by_field_name("operand")
        if node is not None and node.type != "identifier":
            self.visit(node)
        elif func.type == "selector_expression":
            obj = func.child_by_field_name("operand")
            if obj is not None:
                self.ref("use", self.expr(obj), obj)

    def visit_composite_literal(self, node: Node) -> None:
        type_node = node.child_by_field_name("type")
        expr = self.expr(type_node)
        if expr[0] in ("n", "o", "a"):
            self.ref("call", expr, type_node)
        elif type_node is not None:
            self.visit(type_node)
        self.visit_field(node, "body")

    def visit_keyed_element(self, node: Node) -> None:
        self.visit_field(node, "value")  # the key is a field name, not a reference

    def visit_selector_expression(self, node: Node) -> None:
        self.ref("use", self.expr(node), node)
        self._visit_receiver(node)

    def visit_identifier(self, node: Node) -> None:
        self.ref("use", ["n", self.text(node)], node)

    visit_type_identifier = visit_identifier

    def visit_qualified_type(self, node: Node) -> None:
        self.ref("use", self.expr(node), node)

    def visit_comment(self, node: Node) -> None:
        return
