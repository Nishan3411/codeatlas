"""JavaScript, JSX, TypeScript and TSX share one extractor.

The TypeScript grammar is a superset of the JavaScript one for every node used
here, with one exception (``field_definition`` vs ``public_field_definition``).
"""

from __future__ import annotations

from tree_sitter import Node

from .base import Extractor
from .ir import BUILTIN, SELF, SUPER, UNKNOWN, Expr

FUNCTIONS = {"arrow_function", "function_expression", "generator_function"}
WRAPPERS = {
    "as_expression",
    "satisfies_expression",
    "non_null_expression",
    "parenthesized_expression",
    "await_expression",
}


LITERALS = {"string", "template_string", "number", "array", "regex", "true", "false"}


class JavaScriptExtractor(Extractor):
    lang = "javascript"

    # -- expressions -----------------------------------------------------

    def expr(self, node: Node | None) -> Expr:
        if node is None:
            return UNKNOWN
        kind = node.type
        if kind in ("identifier", "type_identifier", "shorthand_property_identifier"):
            return ["n", self.text(node)]
        if kind == "this":
            return SELF
        if kind == "super":
            return SUPER
        if kind == "member_expression":
            return ["a", self.expr(node.child_by_field_name("object")), self.text(node.child_by_field_name("property"))]
        if kind in ("nested_identifier", "nested_type_identifier"):
            parts = self.text(node).split(".")
            out: Expr = ["n", parts[0]]
            for part in parts[1:]:
                out = ["a", out, part]
            return out
        if kind == "generic_type":
            return self.expr(node.child_by_field_name("name"))
        if kind == "call_expression":
            return ["c", self.expr(node.child_by_field_name("function"))]
        if kind == "new_expression":
            return ["c", self.expr(node.child_by_field_name("constructor"))]
        if kind in WRAPPERS and node.named_child_count:
            return self.expr(node.named_children[0])
        if kind in LITERALS:
            return BUILTIN
        return UNKNOWN

    def _type(self, node: Node | None) -> Expr:
        """``: Foo<T>`` annotation to a declared-type expression."""
        if node is None:
            return UNKNOWN
        return ["t", self.text(node).lstrip(":").strip()[:200]]

    # -- functions -------------------------------------------------------

    def _function(
        self, kind: str, name: str, outer: Node, name_node: Node | None, fn: Node, comment: Node | None = None, **kw
    ) -> int:
        body = fn.child_by_field_name("body")
        returns = fn.child_by_field_name("return_type")
        idx = self.add_symbol(
            kind,
            name,
            outer,
            name_node,
            signature=self.signature(outer, body).removesuffix("=>").strip(),
            doc=self.leading_comment(comment or outer),
            **kw,
        )
        if returns is not None:
            self.facts.symbols[idx].returns = self.text(returns).lstrip(":").strip()[:200]
            self.in_scope(idx, returns)
        self._parameters(fn, idx)
        self.in_scope(idx, body)
        return idx

    def _parameters(self, fn: Node, idx: int) -> None:
        single = fn.child_by_field_name("parameter")  # x => ...
        if single is not None:
            self.bind(self.text(single), UNKNOWN, idx)
            self.facts.symbols[idx].arity = 1
            return
        params = fn.child_by_field_name("parameters")
        items = [p for p in (params.named_children if params is not None else []) if p.type != "comment"]
        self.facts.symbols[idx].arity = len(items)
        for p in items:
            pattern = p.child_by_field_name("pattern") or p
            type_node = p.child_by_field_name("type")
            if pattern.type == "identifier":
                self.bind(self.text(pattern), self._type(type_node), idx)
                if type_node is not None and any(c.type == "accessibility_modifier" for c in p.children):
                    # constructor(private readonly users: UserService)
                    self.bind(self.text(pattern), self._type(type_node), self.facts.symbols[idx].parent)
            else:
                self._bind_pattern(pattern, idx)
            self.in_scope(idx, type_node, p.child_by_field_name("value"))

    def _bind_pattern(self, node: Node, scope: int | None = None, source: Expr = UNKNOWN) -> None:
        """Bind every name in a destructuring pattern. ``source`` is what is being taken apart, when known."""
        if source[0] != "x" and node.type == "object_pattern":
            for child in node.named_children:
                key = child.child_by_field_name("key") if child.type == "pair_pattern" else child
                value = child.child_by_field_name("value") if child.type == "pair_pattern" else child
                if value is not None and value.type in ("identifier", "shorthand_property_identifier_pattern"):
                    self.bind(self.text(value), ["a", source, self.text(key)], scope)
                else:
                    self._bind_pattern(child, scope)
        elif node.type in ("identifier", "shorthand_property_identifier_pattern"):
            self.bind(self.text(node), UNKNOWN, scope)
        elif node.type == "pair_pattern":
            value = node.child_by_field_name("value")
            if value is not None:
                self._bind_pattern(value, scope)
        elif node.type in ("assignment_pattern", "object_assignment_pattern"):
            left = node.child_by_field_name("left")
            if left is not None:
                self._bind_pattern(left, scope)
            right = node.child_by_field_name("right")
            if right is not None:
                self.in_scope(self.scope if scope is None else scope, right)
        else:
            for child in node.named_children:
                self._bind_pattern(child, scope)

    def visit_function_declaration(self, node: Node, outer: Node | None = None) -> None:
        name = node.child_by_field_name("name")
        self._function("function", self.text(name) or "default", outer or node, name, node, exported=outer is not None)

    visit_generator_function_declaration = visit_function_declaration

    def visit_function_signature(self, node: Node, outer: Node | None = None) -> None:
        return  # overload signature; the implementation follows

    def _anonymous(self, node: Node) -> None:
        """Callbacks do not become symbols; their body belongs to the enclosing one."""
        params = node.child_by_field_name("parameters") or node.child_by_field_name("parameter")
        if params is not None:
            if params.type == "identifier":
                self.bind(self.text(params))
            for p in params.named_children:
                pattern = p.child_by_field_name("pattern") or p
                type_node = p.child_by_field_name("type")
                if pattern.type == "identifier":
                    self.bind(self.text(pattern), self._type(type_node))
                else:
                    self._bind_pattern(pattern)
                if type_node is not None:
                    self.visit(type_node)
        self.visit_field(node, "body")

    visit_arrow_function = visit_function_expression = visit_generator_function = _anonymous

    # -- classes ---------------------------------------------------------

    def visit_class_declaration(self, node: Node, outer: Node | None = None) -> int:
        name = node.child_by_field_name("name")
        return self._class(node, self.text(name) or "default", outer or node, name, outer is not None)

    visit_abstract_class_declaration = visit_class_declaration

    def _class(self, node: Node, name: str, outer: Node, name_node: Node | None, exported: bool) -> int:
        body = node.child_by_field_name("body")
        idx = self.add_symbol(
            "class",
            name,
            outer,
            name_node,
            signature=self.signature(outer, body),
            doc=self.leading_comment(outer),
            exported=exported,
        )
        for child in node.children:
            if child.type == "class_heritage":
                self._heritage(child, idx)
            elif child.type == "decorator":
                self._decorator(child, idx)
        self.in_scope(idx, body)
        return idx

    def _heritage(self, node: Node, idx: int) -> None:
        for clause in node.children:
            if clause.type == "implements_clause":
                for t in clause.named_children:
                    self._base("implement", t, idx)
            elif clause.type == "extends_clause":
                self._base("inherit", clause.child_by_field_name("value"), idx)
            elif clause.is_named:  # plain JS: class_heritage holds the expression
                self._base("inherit", clause, idx)

    def _base(self, kind: str, node: Node | None, idx: int) -> None:
        if node is None:
            return
        expr = self.expr(node)
        if expr[0] in ("n", "a"):
            self.facts.symbols[idx].bases.append(expr)
            self.ref(kind, expr, node, idx)
        else:
            self.in_scope(idx, node)

    def _decorator(self, node: Node, idx: int) -> None:
        target = node.named_children[0] if node.named_child_count else None
        if target is None:
            return
        self.facts.symbols[idx].decorators.append(self.text(target)[:160])
        if target.type == "call_expression":
            self.in_scope(idx, target.child_by_field_name("arguments"))
            target = target.child_by_field_name("function")
        if target is not None:
            self.ref("decorate", self.expr(target), target, idx)

    def visit_method_definition(self, node: Node) -> None:
        name = node.child_by_field_name("name")
        self._function("method", self.text(name).lstrip("#"), node, name, node)

    visit_method_signature = visit_abstract_method_signature = visit_method_definition

    def visit_public_field_definition(self, node: Node) -> None:
        name = node.child_by_field_name("name") or node.child_by_field_name("property")
        value, type_node = node.child_by_field_name("value"), node.child_by_field_name("type")
        fn = self._function_in(value)
        if fn is not None:
            self._function("method", self.text(name).lstrip("#"), node, name, fn)
            return
        cls = self.class_scope()
        if cls is not None:
            bound = self._type(type_node) if type_node is not None else self.expr(value)
            self.bind(self.text(name).lstrip("#"), bound, cls)
        for child in (type_node, value):
            if child is not None:
                self.visit(child)

    visit_field_definition = visit_public_field_definition

    def visit_property_signature(self, node: Node) -> None:
        type_node = node.child_by_field_name("type")
        cls = self.class_scope()
        if cls is not None and cls == self.scope:
            self.bind(self.text(node.child_by_field_name("name")), self._type(type_node), cls)
        if type_node is not None:
            self.visit(type_node)

    def visit_interface_declaration(self, node: Node, outer: Node | None = None) -> None:
        name, body = node.child_by_field_name("name"), node.child_by_field_name("body")
        top = outer or node
        idx = self.add_symbol(
            "interface",
            self.text(name),
            top,
            name,
            signature=self.signature(top, body),
            doc=self.leading_comment(top),
            exported=outer is not None,
        )
        for child in node.children:
            if child.type in ("extends_type_clause", "extends_clause"):
                for t in child.named_children:
                    self._base("inherit", t, idx)
        self.in_scope(idx, body)

    def visit_type_alias_declaration(self, node: Node, outer: Node | None = None) -> None:
        name, top = node.child_by_field_name("name"), outer or node
        idx = self.add_symbol(
            "type",
            self.text(name),
            top,
            name,
            signature=self.signature(top, None),
            doc=self.leading_comment(top),
            exported=outer is not None,
        )
        self.in_scope(idx, node.child_by_field_name("value"))

    def visit_enum_declaration(self, node: Node, outer: Node | None = None) -> None:
        name, top = node.child_by_field_name("name"), outer or node
        self.add_symbol(
            "enum",
            self.text(name),
            top,
            name,
            signature=self.signature(top, node.child_by_field_name("body")),
            doc=self.leading_comment(top),
            exported=outer is not None,
        )

    # -- variables -------------------------------------------------------

    def _function_in(self, value: Node | None) -> Node | None:
        """The function a declaration really defines.

        Sees through type assertions and through one call, so
        ``const Page = React.memo(() => ...)`` is a function and not a constant.
        """
        while value is not None and value.type in WRAPPERS and value.named_child_count:
            value = value.named_children[0]
        if value is None:
            return None
        if value.type in FUNCTIONS:
            return value
        if value.type == "call_expression":
            args = value.child_by_field_name("arguments")
            first = args.named_children[0] if args is not None and args.named_child_count else None
            if first is not None and first.type in FUNCTIONS:
                return first
        return None

    def visit_lexical_declaration(self, node: Node, outer: Node | None = None) -> None:
        for decl in node.named_children:
            if decl.type == "variable_declarator":
                self._declarator(decl, outer or node, outer is not None)

    visit_variable_declaration = visit_lexical_declaration

    def _declarator(self, node: Node, stmt: Node, exported: bool) -> None:
        name, value = node.child_by_field_name("name"), node.child_by_field_name("value")
        type_node = node.child_by_field_name("type")
        if name is None:
            return
        required = self._required_module(value)
        if required is not None:
            self._bind_require(name, required, node)
            return
        if name.type != "identifier":
            self._bind_pattern(name, source=self.expr(value) if value is not None else UNKNOWN)
            if value is not None:
                self.visit(value)
            return
        text = self.text(name)
        module_level = (
            self.facts.symbols[self.scope].kind == "module"
            and stmt.parent is not None
            and stmt.parent.type in ("program", "export_statement")
        )
        # With several declarators in one statement each symbol spans its own.
        siblings = [c for c in node.parent.named_children if c.type == "variable_declarator"] if node.parent else []
        outer = stmt if len(siblings) <= 1 else node
        fn = self._function_in(value)
        if fn is not None:
            idx = self._function("function", text, outer, name, fn, comment=stmt, exported=exported)
            if value is not None and value.type == "call_expression":
                self.in_scope(idx, value.child_by_field_name("function"))
            return
        if module_level and value is not None and value.type == "class":
            self._class(value, text, outer, name, exported)
            return
        if module_level and value is not None and value.type == "object" and self._has_methods(value):
            idx = self.add_symbol(
                "object",
                text,
                outer,
                name,
                signature=f"const {text}",
                doc=self.leading_comment(stmt),
                exported=exported,
            )
            self._object_members(value, idx)
            return
        owner = self.scope
        if module_level:
            owner = self.add_symbol(
                "variable",
                text,
                outer,
                name,
                signature=self.signature(outer, None),
                doc=self.leading_comment(stmt),
                exported=exported,
            )
        self.bind(text, self._type(type_node) if type_node is not None else self.expr(value))
        self.in_scope(owner, type_node, value)

    def _has_methods(self, obj: Node) -> bool:
        for m in obj.named_children:
            if m.type == "method_definition":
                return True
            if m.type == "pair" and self._function_in(m.child_by_field_name("value")) is not None:
                return True
        return False

    def _object_members(self, obj: Node, idx: int) -> None:
        saved, self.scope = self.scope, idx
        for m in obj.named_children:
            if m.type != "pair":
                self.visit(m)
                continue
            key, value = m.child_by_field_name("key"), m.child_by_field_name("value")
            fn = self._function_in(value)
            if fn is not None:
                self._function("method", self.text(key).strip("'\""), m, key, fn)
            else:
                self.bind(self.text(key), self.expr(value), idx)
                if value is not None:
                    self.visit(value)
        self.scope = saved

    # -- imports and exports ---------------------------------------------

    def _string(self, node: Node | None) -> str:
        return self.text(node).strip("'\"`") if node is not None else ""

    def visit_import_statement(self, node: Node) -> None:
        source = self._string(node.child_by_field_name("source"))
        clause = next((c for c in node.children if c.type == "import_clause"), None)
        if clause is None:
            if source:
                self.add_import(source, None, "", node)
            return
        for child in clause.named_children:
            if child.type == "identifier":
                self.add_import(source, "default", self.text(child), node)
            elif child.type == "namespace_import":
                self.add_import(source, None, self.text(child.named_children[0]), node)
            elif child.type == "named_imports":
                for spec in child.named_children:
                    if spec.type != "import_specifier":
                        continue
                    name = self.text(spec.child_by_field_name("name"))
                    alias = spec.child_by_field_name("alias")
                    self.add_import(source, name, self.text(alias) if alias is not None else name, spec)

    def _required_module(self, value: Node | None) -> str | None:
        if value is None or value.type != "call_expression":
            return None
        func, args = value.child_by_field_name("function"), value.child_by_field_name("arguments")
        if self.text(func) != "require" or args is None or args.named_child_count != 1:
            return None
        return self._string(args.named_children[0]) if args.named_children[0].type == "string" else None

    def _bind_require(self, pattern: Node, module: str, node: Node) -> None:
        if pattern.type == "identifier":
            self.add_import(module, "default", self.text(pattern), node)
            return
        for child in pattern.named_children:
            if child.type == "shorthand_property_identifier_pattern":
                self.add_import(module, self.text(child), self.text(child), child)
            elif child.type == "pair_pattern":
                value = child.child_by_field_name("value")
                if value is not None and value.type == "identifier":
                    self.add_import(module, self.text(child.child_by_field_name("key")), self.text(value), child)

    def visit_export_statement(self, node: Node) -> None:
        source = node.child_by_field_name("source")
        decl = node.child_by_field_name("declaration")
        default = any(c.type == "default" for c in node.children)
        if source is not None:
            self._reexport(node, self._string(source))
            return
        if decl is not None:
            before = len(self.facts.symbols)
            handler = getattr(self, "visit_" + decl.type, None)
            if handler is None:
                self.visit(decl)
            else:
                handler(decl, node)
            for sym in self.facts.symbols[before:]:
                if sym.parent == 0:
                    self.facts.exports["default" if default else sym.name] = ["n", sym.name]
            for deco in (c for c in node.children if c.type == "decorator"):
                if before < len(self.facts.symbols):
                    self._decorator(deco, before)
            return
        value = node.child_by_field_name("value")
        if value is not None:
            self._export_default(node, value)
            return
        clause = next((c for c in node.children if c.type == "export_clause"), None)
        for spec in clause.named_children if clause is not None else []:
            name, alias = spec.child_by_field_name("name"), spec.child_by_field_name("alias")
            self.facts.exports[self.text(alias if alias is not None else name)] = ["n", self.text(name)]

    def _reexport(self, node: Node, module: str) -> None:
        clause = next((c for c in node.children if c.type in ("export_clause", "namespace_export")), None)
        if clause is None:
            self.facts.star_exports.append(module)
            self.add_import(module, "*", "", node)
        elif clause.type == "namespace_export":
            self.facts.exports[self.text(clause.named_children[0])] = ["from", module, None]
            self.add_import(module, None, "", node)
        else:
            for spec in clause.named_children:
                name, alias = self.text(spec.child_by_field_name("name")), spec.child_by_field_name("alias")
                self.facts.exports[self.text(alias) if alias is not None else name] = ["from", module, name]
                self.add_import(module, name, "", spec)

    def _export_default(self, node: Node, value: Node) -> None:
        fn = self._function_in(value)
        if value.type == "class":
            self._class(value, "default", node, None, True)
        elif fn is not None:
            self._function("function", "default", node, None, fn, exported=True)
        elif value.type == "object" and self._has_methods(value):
            idx = self.add_symbol(
                "object", "default", node, None, signature="export default {...}", doc=self.leading_comment(node)
            )
            self._object_members(value, idx)
        else:
            self.facts.exports["default"] = self._unwrap_default(value)
            self.visit(value)
            return
        self.facts.exports["default"] = ["n", "default"]

    def _unwrap_default(self, value: Node) -> Expr:
        """``export default connect(x)(Page)`` exports Page for our purposes."""
        while value.type == "call_expression":
            args = value.child_by_field_name("arguments")
            items = args.named_children if args is not None else []
            inner = next((a for a in items if a.type in ("identifier", "call_expression")), None)
            if inner is None:
                break
            value = inner
        return self.expr(value)

    def visit_assignment_expression(self, node: Node) -> None:
        left, right = node.child_by_field_name("left"), node.child_by_field_name("right")
        target = self.text(left) if left is not None and left.type == "member_expression" else ""
        if target == "module.exports" and right is not None:
            if right.type == "object":
                for m in right.named_children:
                    if m.type == "shorthand_property_identifier":
                        self.facts.exports[self.text(m)] = ["n", self.text(m)]
                    elif m.type == "pair":
                        key = self.text(m.child_by_field_name("key"))
                        self.facts.exports[key] = self.expr(m.child_by_field_name("value"))
            else:
                self.facts.exports["default"] = self.expr(right)
        elif target.startswith(("exports.", "module.exports.")) and right is not None:
            name = target.rsplit(".", 1)[1]
            fn = self._function_in(right)
            if fn is not None:
                self._function("function", name, node, left, fn, exported=True)
                self.facts.exports[name] = ["n", name]
                return
            self.facts.exports[name] = self.expr(right)
        elif target.startswith("this.") and target.count(".") == 1:
            cls = self.class_scope()
            if cls is not None:
                self.bind_attribute(target[5:].lstrip("#"), self.expr(right), cls)
        elif left is not None:
            self.visit(left)
        if right is not None:
            self.visit(right)

    # -- references ------------------------------------------------------

    def visit_call_expression(self, node: Node) -> None:
        func, args = node.child_by_field_name("function"), node.child_by_field_name("arguments")
        if func is not None and func.type == "import" and args is not None and args.named_child_count:
            self.add_import(self._string(args.named_children[0]), None, "", node)  # dynamic import()
            return
        module = self._required_module(node)
        if module is not None:
            self.add_import(module, None, "", node)
            return
        expr = self.expr(func)
        if expr[0] == "x" and func is not None:
            self.visit(func)
        elif expr[0] not in ("x", "s", "u"):
            self.ref("call", expr, func, argc=args.named_child_count if args is not None else -1)
            self._visit_receiver(func)
        if args is not None:
            self.visit(args)

    def visit_new_expression(self, node: Node) -> None:
        ctor = node.child_by_field_name("constructor")
        if ctor is not None:
            self.ref("call", self.expr(ctor), ctor)
        self.visit_field(node, "arguments")

    def _visit_receiver(self, func: Node) -> None:
        node = func
        while node is not None and node.type == "member_expression":
            node = node.child_by_field_name("object")
        if node is not None and node.type not in ("identifier", "this", "super"):
            self.visit(node)
        elif func.type == "member_expression":
            obj = func.child_by_field_name("object")
            if obj is not None:
                self.ref("use", self.expr(obj), obj)

    def visit_member_expression(self, node: Node) -> None:
        self.ref("use", self.expr(node), node)
        self._visit_receiver(node)

    def visit_identifier(self, node: Node) -> None:
        self.ref("use", ["n", self.text(node)], node)

    visit_type_identifier = visit_shorthand_property_identifier = visit_identifier

    def visit_nested_type_identifier(self, node: Node) -> None:
        self.ref("use", self.expr(node), node)

    def _jsx(self, node: Node) -> None:
        name = node.child_by_field_name("name")
        if name is not None:
            text = self.text(name)
            if text[:1].isupper() or "." in text:
                self.ref("use", self.expr(name), name)
        for child in node.named_children:
            if child != name:
                self.visit(child)

    visit_jsx_opening_element = visit_jsx_self_closing_element = _jsx

    def visit_jsx_closing_element(self, node: Node) -> None:
        return

    def visit_catch_clause(self, node: Node) -> None:
        param = node.child_by_field_name("parameter")
        if param is not None:
            self._bind_pattern(param)
        self.visit_field(node, "body")

    def visit_for_in_statement(self, node: Node) -> None:
        left = node.child_by_field_name("left")
        if left is not None:
            self._bind_pattern(left)
        self.visit_field(node, "right")
        self.visit_field(node, "body")

    def visit_comment(self, node: Node) -> None:
        return


class TypeScriptExtractor(JavaScriptExtractor):
    lang = "typescript"
