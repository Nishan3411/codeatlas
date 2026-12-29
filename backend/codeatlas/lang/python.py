from __future__ import annotations

import inspect

from tree_sitter import Node

from .base import MAX_DOC, Extractor
from .ir import BUILTIN, SELF, SUPER, UNKNOWN, Expr

LITERALS = {
    "string",
    "concatenated_string",
    "integer",
    "float",
    "list",
    "dictionary",
    "set",
    "tuple",
    "list_comprehension",
    "dictionary_comprehension",
    "set_comprehension",
    "true",
    "false",
}


class PythonExtractor(Extractor):
    lang = "python"

    def enter_module(self, root: Node) -> None:
        self.facts.symbols[0].doc = self.docstring(root)

    def docstring(self, block: Node | None) -> str:
        if block is None:
            return ""
        for child in block.children:
            if child.type == "comment":
                continue
            if child.type == "expression_statement" and child.named_child_count:
                child = child.named_children[0]
            if child.type == "string":
                body = [self.text(c) for c in child.children if c.type == "string_content"]
                return inspect.cleandoc("".join(body))[:MAX_DOC]
            return ""
        return ""

    # -- expressions -----------------------------------------------------

    def expr(self, node: Node | None) -> Expr:
        if node is None:
            return UNKNOWN
        kind = node.type
        if kind == "identifier":
            return ["n", self.text(node)]
        if kind == "attribute":
            return [
                "a",
                self.expr(node.child_by_field_name("object")),
                self.text(node.child_by_field_name("attribute")),
            ]
        if kind == "call":
            func = node.child_by_field_name("function")
            if func is not None and func.type == "identifier" and self.text(func) == "super":
                return SUPER
            return ["c", self.expr(func)]
        if kind in ("parenthesized_expression", "await") and node.named_child_count == 1:
            return self.expr(node.named_children[0])
        if kind == "boolean_operator":  # x or Default()
            left = self.expr(node.child_by_field_name("left"))
            return left if left[0] == "c" else self.expr(node.child_by_field_name("right"))
        if kind in LITERALS:
            return BUILTIN
        return UNKNOWN

    # -- definitions -----------------------------------------------------

    def visit_decorated_definition(self, node: Node) -> None:
        definition = node.child_by_field_name("definition")
        decorators = [c for c in node.children if c.type == "decorator"]
        self._define(definition, decorators, node)

    def visit_function_definition(self, node: Node) -> None:
        self._define(node, [], node)

    def visit_class_definition(self, node: Node) -> None:
        self._define(node, [], node)

    def _define(self, node: Node | None, decorators: list[Node], outer: Node) -> None:
        if node is None:
            return
        name_node = node.child_by_field_name("name")
        body = node.child_by_field_name("body")
        name = self.text(name_node)
        deco_text = [self.text(d).lstrip("@").strip()[:160] for d in decorators]
        common = dict(
            signature=self.signature(node, body).rstrip(":"),
            doc=self.docstring(body),
            decorators=deco_text,
            exported=not name.startswith("_") or name.startswith("__"),
        )
        if node.type == "class_definition":
            idx = self.add_symbol("class", name, outer, name_node, **common)
            supers = node.child_by_field_name("superclasses")
            for base in supers.named_children if supers is not None else []:
                if base.type == "keyword_argument":  # metaclass=...
                    self.in_scope(idx, base.child_by_field_name("value"))
                    continue
                if base.type == "subscript":  # Generic[T]
                    base = base.child_by_field_name("value")
                expr = self.expr(base)
                if expr[0] != "x":
                    self.facts.symbols[idx].bases.append(expr)
                    self.ref("inherit", expr, base, idx)
                else:
                    self.in_scope(idx, base)
        else:
            in_class = self.facts.symbols[self.scope].kind == "class"
            idx = self.add_symbol("method" if in_class else "function", name, outer, name_node, **common)
            returns = node.child_by_field_name("return_type")
            if returns is not None:
                self.facts.symbols[idx].returns = self.text(returns)[:200]
                self.in_scope(idx, returns)
            static = "staticmethod" in deco_text
            self._parameters(node.child_by_field_name("parameters"), idx, in_class and not static)
        for deco in decorators:
            target = deco.named_children[0] if deco.named_child_count else None
            if target is None:
                continue
            args = None
            if target.type == "call":
                args = target.child_by_field_name("arguments")
                target = target.child_by_field_name("function")
            self.ref("decorate", self.expr(target), target, idx)
            self.in_scope(idx, args)
        self.in_scope(idx, body)

    def _parameters(self, params: Node | None, idx: int, is_method: bool) -> None:
        count = 0
        for i, p in enumerate(params.named_children if params is not None else []):
            if p.type == "comment":
                continue
            name_node = p.child_by_field_name("name") or (
                p if p.type == "identifier" else next((c for c in p.named_children if c.type == "identifier"), None)
            )
            if name_node is None and p.named_child_count:  # *args: T
                inner = p.named_children[0]
                name_node = inner.named_children[0] if inner.named_child_count else None
            if name_node is None:
                continue
            count += 1
            type_node = p.child_by_field_name("type")
            if i == 0 and is_method:
                self.bind(self.text(name_node), SELF, idx)
            elif type_node is not None:
                self.bind(self.text(name_node), ["t", self.text(type_node)[:200]], idx)
                self.in_scope(idx, type_node)
            else:
                self.bind(self.text(name_node), UNKNOWN, idx)
            self.in_scope(idx, p.child_by_field_name("value"))
        self.facts.symbols[idx].arity = count - (1 if is_method else 0)

    # -- statements ------------------------------------------------------

    def visit_assignment(self, node: Node) -> None:
        left, right = node.child_by_field_name("left"), node.child_by_field_name("right")
        type_node = node.child_by_field_name("type")
        value: Expr = ["t", self.text(type_node)[:200]] if type_node is not None else self.expr(right)
        if type_node is not None:
            self.visit(type_node)
        before = len(self.facts.symbols)
        self._bind_target(left, value, node)
        # "api = Api(app)" at module level: the references belong to the variable,
        # so a change to Api reaches the users of api and not the whole module.
        owner = before if len(self.facts.symbols) > before else self.scope
        self.in_scope(owner, right)

    def _bind_target(self, target: Node | None, value: Expr, stmt: Node) -> None:
        if target is None:
            return
        if target.type == "identifier":
            name = self.text(target)
            here = self.facts.symbols[self.scope]
            # Module-level names are symbols: they can be imported elsewhere.
            if here.kind == "module" and stmt.parent is not None and name not in here.vars:
                self.add_symbol(
                    "variable",
                    name,
                    stmt,
                    target,
                    signature=self.signature(stmt, None),
                    exported=not name.startswith("_"),
                )
            self.bind(name, value)
        elif target.type == "attribute":
            obj = target.child_by_field_name("object")
            cls = self.class_scope()
            if cls is not None and obj is not None and self.text(obj) in ("self", "cls"):
                self.bind_attribute(self.text(target.child_by_field_name("attribute")), value, cls)
            else:
                self.visit(target)
        elif target.type in ("pattern_list", "tuple_pattern", "list_pattern", "tuple", "list"):
            for child in target.named_children:
                self._bind_target(child, UNKNOWN, stmt)
        else:
            self.visit(target)

    def visit_named_expression(self, node: Node) -> None:
        self.bind(self.text(node.child_by_field_name("name")), self.expr(node.child_by_field_name("value")))
        self.visit_field(node, "value")

    def visit_for_statement(self, node: Node) -> None:
        self._bind_loop(node.child_by_field_name("left"))
        for name in ("right", "body", "alternative"):
            self.visit_field(node, name)

    def visit_for_in_clause(self, node: Node) -> None:
        self._bind_loop(node.child_by_field_name("left"))
        self.visit_field(node, "right")

    def _bind_loop(self, target: Node | None) -> None:
        # Not a symbol even at module level, so bypass _bind_target there.
        stack = [target] if target is not None else []
        while stack:
            n = stack.pop()
            if n.type == "identifier":
                self.bind(self.text(n))
            else:
                stack.extend(n.named_children)

    def visit_as_pattern(self, node: Node) -> None:
        value = node.named_children[0]
        alias = node.child_by_field_name("alias")
        if alias is not None and alias.named_child_count and alias.named_children[0].type == "identifier":
            bound = self.expr(value) if value.type == "call" else UNKNOWN
            self.bind(self.text(alias.named_children[0]), bound)
        self.visit(value)

    def visit_lambda(self, node: Node) -> None:
        params = node.child_by_field_name("parameters")
        for p in params.named_children if params is not None else []:
            ident = p if p.type == "identifier" else p.child_by_field_name("name")
            if ident is not None:
                self.bind(self.text(ident))
        self.visit_field(node, "body")

    # -- references ------------------------------------------------------

    def visit_call(self, node: Node) -> None:
        func, args = node.child_by_field_name("function"), node.child_by_field_name("arguments")
        expr = self.expr(func)
        argc = args.named_child_count if args is not None else -1
        if expr[0] == "x":
            if func is not None:
                self.visit(func)
        elif not (expr[0] == "n" and expr[1] == "super"):
            self.ref("call", expr, func, argc=argc)
            self._visit_receiver(func)
        if args is not None:
            self.visit(args)

    def _visit_receiver(self, func: Node) -> None:
        """Inner calls of a chain are references of their own: a().b()."""
        node = func
        while node is not None and node.type == "attribute":
            node = node.child_by_field_name("object")
        if node is not None and node.type != "identifier":
            self.visit(node)
        elif func.type == "attribute":
            obj = func.child_by_field_name("object")
            if obj is not None:
                self.ref("use", self.expr(obj), obj)

    def visit_identifier(self, node: Node) -> None:
        self.ref("use", ["n", self.text(node)], node)

    def visit_attribute(self, node: Node) -> None:
        expr = self.expr(node)
        self.ref("use", expr, node)
        self._visit_receiver(node)

    def visit_keyword_argument(self, node: Node) -> None:
        self.visit_field(node, "value")

    def visit_import_statement(self, node: Node) -> None:
        for child in node.named_children:
            if child.type == "aliased_import":
                self.add_import(
                    self.text(child.child_by_field_name("name")),
                    None,
                    self.text(child.child_by_field_name("alias")),
                    node,
                )
            elif child.type == "dotted_name":
                # "import a.b" binds "a"; the resolver walks a -> a.b by attribute.
                full = self.text(child)
                self.add_import(full, None, full.split(".")[0], node)

    def visit_import_from_statement(self, node: Node) -> None:
        module_node = node.child_by_field_name("module_name")
        module = self.text(module_node)
        for child in node.named_children:
            if child == module_node:
                continue
            if child.type == "wildcard_import":
                self.add_import(module, "*", "", node)
            elif child.type == "aliased_import":
                self.add_import(
                    module,
                    self.text(child.child_by_field_name("name")),
                    self.text(child.child_by_field_name("alias")),
                    child,
                )
            elif child.type == "dotted_name":
                self.add_import(module, self.text(child), self.text(child), child)

    def visit_future_import_statement(self, node: Node) -> None:
        return

    def visit_global_statement(self, node: Node) -> None:
        return
