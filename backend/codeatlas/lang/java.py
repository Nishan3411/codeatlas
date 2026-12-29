from __future__ import annotations

from tree_sitter import Node

from .base import Extractor
from .ir import BUILTIN, SELF, SUPER, UNKNOWN, Expr

LITERALS = {"string_literal", "decimal_integer_literal", "class_literal", "array_creation_expression", "true", "false"}


class JavaExtractor(Extractor):
    lang = "java"
    package_scope = True

    # -- expressions -----------------------------------------------------

    def expr(self, node: Node | None) -> Expr:
        if node is None:
            return UNKNOWN
        kind = node.type
        if kind in ("identifier", "type_identifier"):
            return ["n", self.text(node)]
        if kind == "this":
            return SELF
        if kind == "super":
            return SUPER
        if kind == "field_access":
            return ["a", self.expr(node.child_by_field_name("object")), self.text(node.child_by_field_name("field"))]
        if kind == "method_invocation":
            obj, name = node.child_by_field_name("object"), self.text(node.child_by_field_name("name"))
            return ["c", ["n", name] if obj is None else ["a", self.expr(obj), name]]
        if kind in ("object_creation_expression", "cast_expression"):
            return ["t", self.text(node.child_by_field_name("type"))]
        if kind == "generic_type":
            return self.expr(node.named_children[0])
        if kind == "scoped_type_identifier":
            parts = self.text(node).split("<")[0].split(".")
            out: Expr = ["n", parts[0].strip()]
            for part in parts[1:]:
                out = ["a", out, part.strip()]
            return out
        if kind == "parenthesized_expression" and node.named_child_count == 1:
            return self.expr(node.named_children[0])
        if kind in LITERALS:
            return BUILTIN
        return UNKNOWN

    # -- declarations ----------------------------------------------------

    def _dotted(self, node: Node) -> str:
        return next((self.text(c) for c in node.named_children if c.type in ("scoped_identifier", "identifier")), "")

    def visit_package_declaration(self, node: Node) -> None:
        self.facts.package = self._dotted(node)

    def visit_import_declaration(self, node: Node) -> None:
        name = self._dotted(node)
        static = any(c.type == "static" for c in node.children)
        if any(c.type == "asterisk" for c in node.children):
            self.add_import(name, "*", "", node, static)
        else:
            module, _, last = name.rpartition(".")
            self.add_import(module, last, last, node, static)

    def _modifiers(self, node: Node, idx: int) -> None:
        mods = next((c for c in node.children if c.type == "modifiers"), None)
        for m in mods.named_children if mods is not None else []:
            if m.type in ("marker_annotation", "annotation"):
                self.facts.symbols[idx].decorators.append(self.text(m).lstrip("@")[:160])
                name = m.child_by_field_name("name")
                if name is not None and name.type == "identifier":
                    self.ref("decorate", self.expr(name), name, idx)
                self.in_scope(idx, m.child_by_field_name("arguments"))

    def _is_public(self, node: Node) -> bool:
        mods = next((c for c in node.children if c.type == "modifiers"), None)
        return mods is not None and any(c.type == "public" for c in mods.children)

    def _type_decl(self, node: Node, kind: str) -> None:
        name_node, body = node.child_by_field_name("name"), node.child_by_field_name("body")
        idx = self.add_symbol(
            kind,
            self.text(name_node),
            node,
            name_node,
            signature=self.signature(node, body),
            doc=self.leading_comment(node),
            exported=self._is_public(node),
        )
        self._modifiers(node, idx)
        for child in node.children:
            if child.type not in ("superclass", "super_interfaces", "extends_interfaces"):
                continue
            rel = "implement" if child.type == "super_interfaces" else "inherit"
            types = child.named_children
            if types and types[0].type == "type_list":
                types = types[0].named_children
            for t in types:
                expr = self.expr(t)
                if expr[0] != "x":
                    self.facts.symbols[idx].bases.append(expr)
                    self.ref(rel, expr, t, idx)
                self._type_arguments(t, idx)
        if node.type == "record_declaration":
            self._parameters(node.child_by_field_name("parameters"), idx)
        self.in_scope(idx, body)

    def _type_arguments(self, node: Node, idx: int) -> None:
        for c in node.named_children:
            if c.type == "type_arguments":
                self.in_scope(idx, c)

    def visit_class_declaration(self, node: Node) -> None:
        self._type_decl(node, "class")

    visit_record_declaration = visit_class_declaration

    def visit_interface_declaration(self, node: Node) -> None:
        self._type_decl(node, "interface")

    visit_annotation_type_declaration = visit_interface_declaration

    def visit_enum_declaration(self, node: Node) -> None:
        self._type_decl(node, "enum")

    def visit_enum_constant(self, node: Node) -> None:
        cls = self.class_scope()
        if cls is not None:
            self.bind(self.text(node.child_by_field_name("name")), SELF, cls)
        for name in ("arguments", "body"):
            self.visit_field(node, name)

    def visit_method_declaration(self, node: Node) -> None:
        name_node, body = node.child_by_field_name("name"), node.child_by_field_name("body")
        type_node = node.child_by_field_name("type")
        owner = self.facts.symbols[self.scope]
        idx = self.add_symbol(
            "method",
            self.text(name_node),
            node,
            name_node,
            signature=self.signature(node, body).rstrip(";"),
            doc=self.leading_comment(node),
            exported=self._is_public(node) or owner.kind == "interface",
        )
        if type_node is not None:
            self.facts.symbols[idx].returns = self.text(type_node)[:200]
            self.in_scope(idx, type_node)
        self._modifiers(node, idx)
        self._parameters(node.child_by_field_name("parameters"), idx)
        self.in_scope(idx, body)

    visit_constructor_declaration = visit_compact_constructor_declaration = visit_method_declaration

    def _parameters(self, params: Node | None, idx: int) -> None:
        arity = 0
        for p in params.named_children if params is not None else []:
            if p.type not in ("formal_parameter", "spread_parameter"):
                continue
            arity += 1
            type_node, name = p.child_by_field_name("type"), p.child_by_field_name("name")
            if p.type == "spread_parameter":
                decl = next((c for c in p.named_children if c.type == "variable_declarator"), None)
                name = decl.child_by_field_name("name") if decl is not None else None
            if name is not None:
                self.bind(self.text(name), self._declared(type_node), idx)
            self.in_scope(idx, type_node)
        if self.facts.symbols[idx].kind == "method":
            self.facts.symbols[idx].arity = arity

    # -- variables -------------------------------------------------------

    def _declared(self, type_node: Node | None) -> Expr:
        text = self.text(type_node)
        return UNKNOWN if text in ("", "var") else ["t", text[:200]]

    def _declaration(self, node: Node) -> None:
        type_node = node.child_by_field_name("type")
        inferred = self.text(type_node) == "var"
        for d in node.children_by_field_name("declarator"):
            value = d.child_by_field_name("value")
            self.bind(
                self.text(d.child_by_field_name("name")), self.expr(value) if inferred else self._declared(type_node)
            )
            if value is not None:
                self.visit(value)
        if type_node is not None and not inferred:
            self.visit(type_node)

    visit_field_declaration = visit_local_variable_declaration = visit_constant_declaration = _declaration

    def visit_enhanced_for_statement(self, node: Node) -> None:
        type_node = node.child_by_field_name("type")
        self.bind(self.text(node.child_by_field_name("name")), self._declared(type_node))
        for name in ("type", "value", "body"):
            self.visit_field(node, name)

    def visit_resource(self, node: Node) -> None:
        name = node.child_by_field_name("name")
        if name is not None:
            self.bind(self.text(name), self._declared(node.child_by_field_name("type")))
        self.descend(node)

    def visit_catch_formal_parameter(self, node: Node) -> None:
        self.bind(self.text(node.child_by_field_name("name")))
        for c in node.named_children:
            if c.type == "catch_type":
                self.visit(c)

    def visit_instanceof_expression(self, node: Node) -> None:
        name, right = node.child_by_field_name("name"), node.child_by_field_name("right")
        if name is not None and right is not None:
            self.bind(self.text(name), self._declared(right))
        self.descend(node)

    def visit_lambda_expression(self, node: Node) -> None:
        params = node.child_by_field_name("parameters")
        if params is not None:
            if params.type == "identifier":
                self.bind(self.text(params))
            for p in params.named_children:
                name = p if p.type == "identifier" else p.child_by_field_name("name")
                if name is not None:
                    self.bind(self.text(name), self._declared(p.child_by_field_name("type")))
        self.visit_field(node, "body")

    # -- references ------------------------------------------------------

    def visit_method_invocation(self, node: Node) -> None:
        obj, name, args = (node.child_by_field_name(f) for f in ("object", "name", "arguments"))
        expr: Expr = ["n", self.text(name)] if obj is None else ["a", self.expr(obj), self.text(name)]
        # In a fluent chain the callee sits lines below its receiver: cite the name.
        self.ref("call", expr, name, argc=args.named_child_count if args is not None else -1)
        if obj is not None and obj.type not in ("this", "super"):
            self.visit(obj)
        if args is not None:
            self.visit(args)

    def visit_object_creation_expression(self, node: Node) -> None:
        type_node = node.child_by_field_name("type")
        if type_node is not None:
            self.ref("call", self.expr(type_node), type_node)
            self._type_arguments(type_node, self.scope)
        self.visit_field(node, "arguments")
        for c in node.named_children:
            if c.type == "class_body":  # anonymous class
                self.visit(c)

    def visit_method_reference(self, node: Node) -> None:
        parts = node.named_children
        if len(parts) == 2:
            self.ref("use", ["a", self.expr(parts[0]), self.text(parts[1])], node)
            self.visit(parts[0])
        else:
            self.descend(node)

    def visit_field_access(self, node: Node) -> None:
        self.ref("use", self.expr(node), node)
        obj = node.child_by_field_name("object")
        if obj is not None and obj.type not in ("this", "super"):
            self.visit(obj)

    def visit_identifier(self, node: Node) -> None:
        self.ref("use", ["n", self.text(node)], node)

    visit_type_identifier = visit_identifier

    def visit_scoped_type_identifier(self, node: Node) -> None:
        self.ref("use", self.expr(node), node)

    def visit_line_comment(self, node: Node) -> None:
        return

    visit_block_comment = visit_line_comment
