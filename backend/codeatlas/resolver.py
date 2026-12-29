"""Symbol resolution: turns per-file facts into a repository-wide graph.

This is a small abstract interpreter. Evaluating a receiver expression yields a
*value* (a module, a class, an instance of a class, something external...) and
calls are then looked up as members of that value. Each edge records how much
of that evaluation was certain:

``exact``   the definition is visible from the reference without leaving the
            file, class or package: lexical scope, ``self.method``, a sibling
            file of the same Go or Java package.
``import``  found by following explicit imports, or through the declared or
            constructed type of the receiver.
``name``    nothing is known about the receiver; the target is a method that
            shares the name. Kept only when few candidates exist, and every
            candidate is recorded with the number of alternatives.

What cannot be resolved is counted, not guessed.
"""

from __future__ import annotations

import builtins
import posixpath
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field

from .lang import family_of
from .lang.ir import Expr, FileFacts, Import, Symbol
from .modules import GoModules, JavaModules, JavaScriptModules, PythonModules

EXACT, IMPORT, NAME = "exact", "import", "name"
# What a name is expected to be. Java keeps the three namespaces apart.
VALUE, CALL, TYPE = "value", "call", "type"
RANK = {NAME: 0, IMPORT: 1, EXACT: 2}
CLASS_LIKE = {"class", "interface", "enum", "object", "type"}
MAX_NAME_CANDIDATES = 4
MAX_DEPTH = 14

# Method names that belong to the standard types of a language. Without a known
# receiver type, `x.get()` says nothing about a repository method called get.
_COMMON = {
    "python": {n for t in (str, bytes, list, dict, set, int, float) for n in dir(t)}
    | set(
        "read write close open flush seek readline readlines send recv run start stop next save delete filter first all one "
        "query commit rollback execute fetchone fetchall debug info warning error exception critical log group match".split()
    ),
    "js": set(
        "then catch finally map filter forEach reduce some every find findIndex indexOf includes push pop shift unshift slice "
        "splice concat join sort reverse keys values entries get set has add delete clear toString valueOf split replace trim "
        "toLowerCase toUpperCase substring substr charAt match test exec call apply bind log warn error info debug json text "
        "preventDefault stopPropagation addEventListener removeEventListener querySelector focus blur click emit on off once "
        "next close open send write read end pipe flat flatMap startsWith endsWith padStart padEnd fill at render update".split()
    ),
    "go": set(
        "Error String Close Read Write Len Less Swap Lock Unlock RLock RUnlock Add Done Wait Get Set Name Now Sub Unix "
        "Format Reset Bytes Scan Next Err Run Printf Println Fatal Fatalf Errorf Log Logf Helper Header".split()
    ),
    "java": set(
        "equals hashCode toString get set add remove put size isEmpty contains containsKey iterator next hasNext stream map "
        "filter collect forEach length charAt substring split trim append close read write run call accept apply test compareTo "
        "getClass getName name values valueOf ordinal of build clear addAll keySet entrySet getKey getValue println print "
        "format matches replace indexOf startsWith endsWith".split()
    ),
}

# Names that exist without an import. Knowing that `JSON` is not ours keeps
# `JSON.parse(x)` from being matched to a repository method called parse.
_BUILTINS = {
    "python": frozenset(dir(builtins)) | {"__file__", "__name__"},
    "js": frozenset(
        "Array ArrayBuffer Atomics BigInt Blob Boolean Buffer Date Error EventSource File FileReader FormData Headers Infinity Intl "
        "JSON Map Math NaN Number Object Promise Proxy Reflect RegExp Request Response Set String Symbol TextDecoder TextEncoder "
        "TypeError RangeError URL URLSearchParams Uint8Array WeakMap WeakSet WebSocket Worker XMLHttpRequest alert clearInterval "
        "clearTimeout console crypto customElements decodeURIComponent document encodeURIComponent fetch global globalThis history "
        "isFinite isNaN localStorage location navigator parseFloat parseInt performance process queueMicrotask "
        "requestAnimationFrame screen sessionStorage setImmediate setInterval setTimeout structuredClone window".split()
    ),
    "go": frozenset(
        "append cap clear close complex copy delete error imag len make max min new panic print println real recover string bool byte "
        "rune int int8 int16 int32 int64 uint uint8 uint16 uint32 uint64 uintptr float32 float64 complex64 complex128 any".split()
    ),
    # java.lang is always imported.
    "java": frozenset(
        "Appendable ArithmeticException AssertionError AutoCloseable Boolean Byte CharSequence Character Class ClassCastException "
        "ClassLoader ClassNotFoundException Cloneable Comparable Double Enum Error Exception Float IllegalArgumentException "
        "IllegalStateException IndexOutOfBoundsException Integer InterruptedException Iterable Long Math NullPointerException Number "
        "NumberFormatException Object Override Process ProcessBuilder Record Runnable Runtime RuntimeException Short String "
        "StringBuffer StringBuilder System Thread ThreadLocal Throwable UnsupportedOperationException Void".split()
    ),
}


@dataclass(slots=True)
class Val:
    tag: str  # sym inst super mod pkg gopkg ext local
    path: str = ""
    idx: int = 0
    conf: str = EXACT
    rule: str = ""


EXTERNAL = Val("ext")
LOCAL = Val("local")


@dataclass(slots=True)
class Edge:
    src: tuple[str, int]
    dst: tuple[str, int]
    kind: str
    confidence: str
    rule: str
    lines: list[int]
    candidates: int = 1


@dataclass
class Resolution:
    edges: list[Edge]
    externals: dict[str, Counter] = field(default_factory=dict)  # path -> module counts
    stats: dict = field(default_factory=dict)


class Resolver:
    def __init__(self, files: dict[str, FileFacts], configs: dict[str, str] | None = None, is_test=lambda path: False):
        self.files = files
        self.is_test = is_test
        configs = configs or {}
        self.py = PythonModules(files)
        self.js = JavaScriptModules(files, configs)
        self.go = GoModules(files, configs)
        self.java = JavaModules(files)
        self.family = {p: family_of(f.lang) for p, f in files.items()}

        self.children: dict[str, dict[int, dict[str, list[int]]]] = {}
        self.go_methods: dict[tuple[str, str], dict[str, tuple[str, int]]] = defaultdict(dict)
        self.go_scope: dict[tuple[str, str], dict[str, tuple[str, int]]] = defaultdict(dict)
        self.methods_by_name: dict[str, dict[str, list[tuple[str, int]]]] = defaultdict(lambda: defaultdict(list))
        self.import_alias: dict[str, dict[str, Import]] = {}
        for path, facts in files.items():
            self._index_file(path, facts)
        self._import_cache: dict[tuple[str, str, str | None], Val | None] = {}
        self._member_cache: dict[tuple[str, int, str], Val | None] = {}
        self._active: set[tuple] = set()

    def _index_file(self, path: str, facts: FileFacts) -> None:
        kids: dict[int, dict[str, list[int]]] = defaultdict(lambda: defaultdict(list))
        family, folder = self.family[path], posixpath.dirname(path)
        for idx, sym in enumerate(facts.symbols):
            if idx == 0:
                continue
            if family == "go":
                if sym.owner:
                    self.go_methods[(folder, sym.owner)].setdefault(sym.name, (path, idx))
                elif sym.parent == 0:
                    self.go_scope[(folder, facts.package)].setdefault(sym.name, (path, idx))
            if not sym.owner:
                kids[sym.parent][sym.name].append(idx)
            if sym.kind == "method":
                self.methods_by_name[family][sym.name].append((path, idx))
        self.children[path] = kids
        self.import_alias[path] = {i.alias: i for i in facts.imports if i.alias and i.name != "*"}

    # -- values ----------------------------------------------------------

    def sym(self, path: str, idx: int) -> Symbol:
        return self.files[path].symbols[idx]

    def eval(self, expr: Expr, path: str, scope: int, depth: int = 0, mode: str = VALUE) -> Val | None:
        if depth > MAX_DEPTH:
            return None
        tag = expr[0]
        if tag == "n":
            return self.lookup(expr[1], path, scope, depth + 1, mode)
        if tag == "o":
            return self.module_scope(expr[1], path, depth + 1)
        if tag == "a":
            base = self.eval(expr[1], path, scope, depth + 1, TYPE if mode == TYPE else VALUE)
            return self.member(base, expr[2], depth + 1, mode=mode) if base else None
        if tag == "c":
            func = self.eval(expr[1], path, scope, depth + 1, CALL)
            return self.call_result(func, depth + 1) if func else None
        if tag == "t":
            return self.eval_type(expr[1], path, scope, depth + 1)
        if tag == "e":
            return EXTERNAL
        if tag == "s":
            return self.self_value(path, scope)
        if tag == "u":
            cls = self.self_value(path, scope)
            return Val("super", cls.path, cls.idx, EXACT, "super") if cls else None
        return None

    def self_value(self, path: str, scope: int) -> Val | None:
        idx = scope
        while idx > 0:
            sym = self.sym(path, idx)
            if sym.owner:
                hit = self.go_scope[(posixpath.dirname(path), self.files[path].package)].get(sym.owner)
                return Val("inst", *hit, EXACT, "self") if hit else None
            if sym.kind in CLASS_LIKE:
                return Val("inst", path, idx, EXACT, "self")
            idx = sym.parent
        return None

    def lookup(self, name: str, path: str, scope: int, depth: int, mode: str = VALUE) -> Val | None:
        """Lexical scoping, innermost first, then imports, then the package."""
        family = self.family[path]
        kids = self.children[path]
        idx = scope
        while idx > 0:
            sym = self.sym(path, idx)
            if sym.kind in CLASS_LIKE:
                if family == "java":
                    hit = self.member(Val("inst", path, idx), name, depth, implicit=True, mode=mode)
                    if hit is not None and hit.tag != "ext":
                        return hit
                elif idx == scope and name in kids[idx]:
                    return Val("sym", path, kids[idx][name][0], EXACT, "class-scope")
            else:
                if name in kids[idx]:
                    return Val("sym", path, kids[idx][name][0], EXACT, "local-scope")
                if name in sym.vars and mode != TYPE and not (family == "java" and mode == CALL):
                    return self.eval_vars(sym.vars[name], path, idx, name, depth) or LOCAL
            idx = sym.parent
        return self.module_scope(name, path, depth)

    def module_scope(self, name: str, path: str, depth: int) -> Val | None:
        family, facts = self.family[path], self.files[path]
        own = self.children[path][0].get(name)
        imported = self.import_alias[path].get(name)
        # "try: from x import y / except ImportError: y = None" is still an import.
        if own and not (imported and all(facts.symbols[i].kind == "variable" for i in own)):
            defs = [i for i in own if facts.symbols[i].kind != "variable"] or own
            return Val("sym", path, defs[-1], EXACT, "file-scope")
        if imported:
            return self.resolve_import(path, imported, depth + 1)
        if name in facts.symbols[0].vars:
            return LOCAL
        if family == "go":
            hit = self.go_scope[(posixpath.dirname(path), facts.package)].get(name)
            if hit:
                return Val("sym", *hit, EXACT, "package-scope")
        if family == "java":
            hit = self.java.packages.get(facts.package, {}).get(name)
            if hit:
                return Val("sym", *hit, EXACT, "package-scope")
        for imp in facts.imports:
            if imp.name != "*" or imp.alias:
                continue
            hit = self.wildcard(path, imp, name, depth + 1)
            if hit is not None:
                return hit
        return EXTERNAL if name in _BUILTINS[family] else None

    def wildcard(self, path: str, imp: Import, name: str, depth: int) -> Val | None:
        family = self.family[path]
        if family == "java":
            if imp.static:
                hit = self.java.find(imp.module)
                if hit and not hit[2]:
                    return self.member(Val("sym", hit[0], hit[1], IMPORT), name, depth)
                return None
            hit = self.java.packages.get(imp.module, {}).get(name)
            return Val("sym", *hit, IMPORT, "wildcard-import") if hit else None
        target = self.resolve_module(path, imp.module)
        if target is None or target.tag == "ext" or name.startswith("_"):
            return None
        val = self.member(target, name, depth)
        return Val(val.tag, val.path, val.idx, IMPORT, "wildcard-import") if val and val.path else None

    def eval_vars(self, exprs: list[Expr], path: str, scope: int, name: str, depth: int) -> Val | None:
        """All values a variable may hold must agree, otherwise it is unknown."""
        key = (path, scope, name)
        if key in self._active or depth > MAX_DEPTH:
            return None
        self._active.add(key)
        try:
            found: dict[tuple, Val] = {}
            for e in exprs:
                val = self.eval(e, path, scope, depth + 1)
                if val is not None and val.tag != "local":
                    found[(val.tag, val.path, val.idx)] = val
        finally:
            self._active.discard(key)
        if len(found) != 1:
            return None
        val = next(iter(found.values()))
        if val.tag == "inst" and val.rule != "self":
            return Val("inst", val.path, val.idx, IMPORT, val.rule or "assigned-type")
        return val

    # -- types and members -----------------------------------------------

    _WRAPPER = re.compile(
        r"^(?:typing\.)?(Optional|Promise|Final|ClassVar|Annotated|Awaitable|Readonly|Partial)\s*[\[<](.+)[\]>]$", re.S
    )
    _NAMED = re.compile(r"^([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*(?:[<\[].*)?$", re.S)

    def eval_type(self, text: str, path: str, scope: int, depth: int) -> Val | None:
        """An instance of the class that a written type names."""
        text = text.strip().strip("'\"").lstrip("*&").strip()
        if text.endswith("[]") or text.startswith(("[", "map[", "chan ", "func(", "(", "{", "typeof ")):
            return EXTERNAL  # containers and function types: members are built in
        wrapped = self._WRAPPER.match(text)
        if wrapped:
            return self.eval_type(wrapped.group(2).split(",")[0], path, scope, depth + 1) if depth < MAX_DEPTH else None
        if text in ("any", "unknown", "Any", "typing.Any"):
            return None  # says nothing, unlike a type from another package
        if "|" in text:
            parts = [p.strip() for p in text.split("|")]
            real = [p for p in parts if p not in ("None", "null", "undefined")]
            return self.eval_type(real[0], path, scope, depth + 1) if len(real) == 1 and depth < MAX_DEPTH else None
        named = self._NAMED.match(text)
        if not named:
            return None
        first, *rest = named.group(1).split(".")
        expr: Expr = ["n", first]
        for part in rest:
            expr = ["a", expr, part]
        val = self.eval(expr, path, scope, depth + 1, TYPE)
        if val is None or val.tag == "local":
            return EXTERNAL if val is None else None
        if val.tag == "sym" and self.sym(val.path, val.idx).kind in CLASS_LIKE:
            return Val("inst", val.path, val.idx, IMPORT, "declared-type")
        return val if val.tag == "ext" else None

    def bases(self, path: str, idx: int, depth: int) -> list[Val]:
        sym = self.sym(path, idx)
        out = []
        key = ("bases", path, idx)
        if key in self._active or depth > MAX_DEPTH:
            return out
        self._active.add(key)
        try:
            for expr in sym.bases:
                val = self.eval(expr, path, sym.parent, depth + 1, TYPE)
                out.append(val if val is not None and val.tag in ("sym", "ext") else EXTERNAL)
        finally:
            self._active.discard(key)
        return out

    def member(self, base: Val, name: str, depth: int, implicit: bool = False, mode: str = VALUE) -> Val | None:
        if depth > MAX_DEPTH:
            return None
        tag = base.tag
        if tag in ("ext", "local"):
            return base if tag == "ext" else None
        if tag == "mod":
            return self.module_member(base.path, name, depth + 1)
        if tag == "pkg":
            return self._python_module(f"{base.path}.{name}", base.rule)
        if tag == "gopkg":
            for (folder, _), scope in self.go_scope.items():
                if folder == base.path and name in scope:
                    return Val("sym", *scope[name], IMPORT, "package-import")
            return None
        if tag == "super":
            return self.inherited(base.path, base.idx, name, depth + 1, set(), mode)
        sym = self.sym(base.path, base.idx)
        if tag == "sym" and sym.kind == "variable":
            held = self.files[base.path].symbols[0].vars.get(sym.name, [])
            val = self.eval_vars(held, base.path, 0, sym.name, depth + 1)
            return self.member(val, name, depth + 1) if val else None
        if tag == "sym" and sym.kind not in CLASS_LIKE:
            return None
        hit = self.class_member(base.path, base.idx, name, depth + 1, set(), mode)
        if hit is None or hit.tag == "ext":
            return hit
        conf = hit.conf if RANK[hit.conf] < RANK[base.conf] else base.conf
        rule = hit.rule if implicit or base.rule in ("", "self") else f"{base.rule}+{hit.rule}"
        return Val(hit.tag, hit.path, hit.idx, conf, rule)

    def class_member(self, path: str, idx: int, name: str, depth: int, seen: set, mode: str = VALUE) -> Val | None:
        """Own members, then fields, then base classes. ``ext`` if a base is unknown."""
        if (path, idx) in seen:
            return None
        seen.add((path, idx))
        sym = self.sym(path, idx)
        own = self.children[path][idx].get(name, [])
        if own and self.family[path] == "java" and mode != VALUE:
            own = [i for i in own if (self.sym(path, i).kind == "method") == (mode == CALL)]
        if own:
            return Val("sym", path, own[0], EXACT, "member")
        if self.family[path] == "go":
            hit = self.go_methods[(posixpath.dirname(path), sym.name)].get(name)
            if hit:
                return Val("sym", *hit, EXACT, "member")
        if name in sym.vars and not (mode != VALUE and self.family[path] == "java"):
            return self.eval_vars(sym.vars[name], path, idx, name, depth + 1) or LOCAL
        return self.inherited(path, idx, name, depth, seen, mode)

    def inherited(self, path: str, idx: int, name: str, depth: int, seen: set, mode: str) -> Val | None:
        external = False
        for base in self.bases(path, idx, depth + 1):
            if base.tag == "ext":
                external = True
                continue
            hit = self.class_member(base.path, base.idx, name, depth + 1, seen, mode)
            if hit is not None and hit.tag == "ext":
                external = True
            elif hit is not None:
                same_file = hit.path == path and hit.conf == EXACT
                return Val(hit.tag, hit.path, hit.idx, EXACT if same_file else IMPORT, "inherited")
        return EXTERNAL if external else None

    def call_result(self, func: Val, depth: int) -> Val | None:
        if func.tag == "ext":
            return func
        if func.tag == "inst":  # cls() in a classmethod
            return func if func.rule == "self" else None
        if func.tag != "sym":
            return None
        sym = self.sym(func.path, func.idx)
        if sym.kind in CLASS_LIKE:
            return Val("inst", func.path, func.idx, IMPORT, "constructed-type")
        if sym.returns:
            key = ("ret", func.path, func.idx)
            if key in self._active:
                return None
            self._active.add(key)
            try:
                val = self.eval_type(sym.returns, func.path, sym.parent, depth + 1)
            finally:
                self._active.discard(key)
            return Val("inst", val.path, val.idx, IMPORT, "return-type") if val and val.tag == "inst" else val
        return None

    # -- modules ---------------------------------------------------------

    def _python_module(self, dotted: str, origin: str) -> Val | None:
        path = self.py.absolute(dotted, origin)
        if path:
            return Val("mod", path, 0, IMPORT, "module-import")
        if self.py.is_package_prefix(dotted):
            return Val("pkg", dotted, 0, IMPORT, origin)
        return None

    def resolve_module(self, path: str, module: str) -> Val | None:
        """The module an import statement names. None: inside the repo but missing."""
        family = self.family[path]
        if family == "python":
            if module.startswith("."):
                stem = self.py.relative_dir(module, path)
                hit = self.py.file_at(stem) if stem is not None else None
                if hit:
                    return Val("mod", hit, 0, IMPORT, "module-import")
                return Val("pkg", stem.replace("/", "."), 0, IMPORT, path) if stem else None
            hit = self._python_module(module, path)
            if hit:
                return hit
            return None if module.split(".")[0] in self.py.roots else EXTERNAL
        if family == "js":
            hit = self.js.resolve(module, path)
            if hit:
                return Val("mod", hit, 0, IMPORT, "module-import")
            return None if module.startswith(".") else EXTERNAL
        if family == "go":
            folder = self.go.resolve(module)
            return Val("gopkg", folder, 0, IMPORT, "package-import") if folder is not None else EXTERNAL
        return None

    def resolve_import(self, path: str, imp: Import, depth: int = 0) -> Val | None:
        key = (path, imp.module, f"{imp.name}\0{imp.alias}")
        if key in self._import_cache:
            return self._import_cache[key]
        if depth > MAX_DEPTH:
            return None
        self._import_cache[key] = None  # breaks import cycles
        val = self._resolve_import(path, imp, depth)
        if val is not None and val.tag in ("sym", "inst"):
            val = Val(val.tag, val.path, val.idx, IMPORT, "imported-name")
        self._import_cache[key] = val
        return val

    def _resolve_import(self, path: str, imp: Import, depth: int) -> Val | None:
        family = self.family[path]
        if family == "java":
            hit = self.java.find(f"{imp.module}.{imp.name}" if imp.name else imp.module)
            if hit is None:
                return EXTERNAL
            val: Val | None = Val("sym", hit[0], hit[1], IMPORT)
            for part in hit[2]:
                val = self.member(val, part, depth + 1) if val else None
            return val
        if family == "python" and imp.name is None and "." in imp.module and imp.alias == imp.module.split(".")[0]:
            top = self._python_module(imp.alias, path)  # "import a.b" binds a
            return top or EXTERNAL
        module = self.resolve_module(path, imp.module)
        if module is None or imp.name is None or module.tag == "ext":
            return module
        return self.member(module, imp.name, depth + 1)

    def module_member(self, path: str, name: str, depth: int) -> Val | None:
        """A name as seen from outside the module, following re-exports."""
        key = ("mm", path, name)
        if key in self._active or depth > MAX_DEPTH:
            return None
        self._active.add(key)
        try:
            if self.family[path] == "js":
                return self._js_export(path, name, depth)
            val = self.module_scope(name, path, depth)
            if (val is None or val.tag == "local") and path.endswith("__init__.py"):
                sub = self.py.file_at(posixpath.join(posixpath.dirname(path), name))
                if sub:
                    return Val("mod", sub, 0, IMPORT, "module-import")
            if val is not None and val.tag == "sym":
                return Val("sym", val.path, val.idx, IMPORT, "module-member")
            return val
        finally:
            self._active.discard(key)

    def _js_export(self, path: str, name: str, depth: int) -> Val | None:
        facts = self.files[path]
        target = facts.exports.get(name)
        if target is not None:
            if target[0] == "from":
                module = self.resolve_module(path, target[1])
                if module is None or target[2] is None:
                    return module
                val = self.member(module, target[2], depth + 1)
            else:
                val = self.eval(target, path, 0, depth + 1)
            if val is not None and val.tag == "sym":
                return Val("sym", val.path, val.idx, IMPORT, "module-member")
            return val
        for module_name in facts.star_exports:
            module = self.resolve_module(path, module_name)
            if module is not None and module.tag == "mod":
                val = self.module_member(module.path, name, depth + 1)
                if val is not None:
                    return val
        # const auth = require("./auth"): the binding is the exports object itself.
        return Val("mod", path, 0, IMPORT, "module-import") if name == "default" and facts.exports else None

    # -- whole repository ------------------------------------------------

    def run(self) -> Resolution:
        edges: dict[tuple, Edge] = {}
        stats: Counter = Counter()
        externals: dict[str, Counter] = defaultdict(Counter)

        def add(src, dst, kind, conf, rule, line, candidates=1) -> None:
            if src == dst and kind not in ("calls", "instantiates"):
                return
            old = edges.get((src, dst, kind))
            if old is None:
                edges[(src, dst, kind)] = Edge(src, dst, kind, conf, rule, [line], candidates)
                return
            if line not in old.lines and len(old.lines) < 50:
                old.lines.append(line)
            if RANK[conf] > RANK[old.confidence]:
                old.confidence, old.rule, old.candidates = conf, rule, candidates

        for path, facts in self.files.items():
            for imp in facts.imports:
                self._import_edges(path, imp, add, externals, stats)
            for ref in facts.refs:
                self._ref_edges(path, ref, add, stats)
        self._override_edges(add)
        self._go_structural_edges(add)
        for e in edges.values():
            e.lines.sort()
        return Resolution(list(edges.values()), dict(externals), dict(stats))

    def _import_edges(self, path, imp, add, externals, stats) -> None:
        stats["imports"] += 1
        if self.family[path] == "java":
            if imp.name == "*":
                known = imp.module in self.java.packages or self.java.find(imp.module)
                stats["imports_internal" if known else "imports_external"] += 1
                if not known:
                    externals[path][imp.module] += 1
                return
            module = None
        else:
            module = self.resolve_module(path, imp.module)
            if module is not None and module.tag == "mod" and module.path != path:
                add((path, 0), (module.path, 0), "imports", IMPORT, "module-import", imp.line)
            if module is not None and module.tag == "gopkg":
                for file in self.go.dirs[module.path]:
                    if not self.is_test(file):
                        add((path, 0), (file, 0), "imports", IMPORT, "package-import", imp.line)
        val = self.resolve_import(path, imp) if imp.name != "*" else module
        if val is not None and val.tag == "ext":
            stats["imports_external"] += 1
            externals[path][imp.module if self.family[path] != "java" else f"{imp.module}.{imp.name}"] += 1
        elif val is None and module is None:
            stats["imports_unresolved"] += 1
        else:
            stats["imports_internal"] += 1
        if val is not None and val.tag in ("sym", "mod") and val.path != path:
            add((path, 0), (val.path, val.idx), "imports", IMPORT, val.rule or "imported-name", imp.line)

    _KINDS = {"inherit": "inherits", "implement": "implements", "decorate": "decorates", "use": "uses"}

    def _ref_edges(self, path, ref, add, stats) -> None:
        is_call = ref.kind in ("call", "new")
        mode = {"call": CALL, "new": TYPE}.get(ref.kind, VALUE)
        val = self.eval(ref.expr, path, ref.scope, 0, mode)
        if ref.expr == ["n", "cls"] and is_call and val is not None and val.tag == "inst":
            val = Val("sym", val.path, val.idx, val.conf, "self")  # cls() in a classmethod
        if is_call:
            stats["calls"] += 1
        if val is not None and val.tag == "sym":
            dst = self._pick_overload(val, ref.argc) if is_call else val.idx
            target = self.sym(val.path, dst)
            if val.path == path and dst == ref.scope and not is_call:
                return
            kind = self._KINDS.get(ref.kind) or ("instantiates" if target.kind in CLASS_LIKE else "calls")
            add((path, ref.scope), (val.path, dst), kind, val.conf, val.rule, ref.line)
            if is_call:
                stats[f"calls_{val.conf}"] += 1
            return
        if not is_call:
            return
        if val is not None and val.tag == "ext":
            stats["calls_external"] += 1
            return
        candidates = self._name_candidates(path, ref) if val is None else []
        if not candidates:
            stats["calls_unresolved"] += 1
            return
        stats["calls_name"] += 1
        rule = "unique-name" if len(candidates) == 1 else "ambiguous-name"
        for dst in candidates:
            add((path, ref.scope), dst, "calls", NAME, rule, ref.line, len(candidates))

    def _pick_overload(self, val: Val, argc: int) -> int:
        if self.family[val.path] != "java" or argc < 0:
            return val.idx
        sym = self.sym(val.path, val.idx)
        same = self.children[val.path][sym.parent].get(sym.name, [])
        return next((i for i in same if self.sym(val.path, i).arity == argc), val.idx)

    def _name_candidates(self, path: str, ref) -> list[tuple[str, int]]:
        if ref.expr[0] != "a":
            return []
        name, family = ref.expr[2], self.family[path]
        if len(name) < 3 or name in _COMMON[family]:
            return []
        hits = self.methods_by_name[family].get(name, [])
        if not self.is_test(path):
            hits = [h for h in hits if not self.is_test(h[0])]
        if family in ("go", "java") and ref.argc >= 0:
            hits = [h for h in hits if self.sym(*h).arity in (ref.argc, -1)]
        return hits if len(hits) <= MAX_NAME_CANDIDATES else []

    def _override_edges(self, add) -> None:
        for path, facts in self.files.items():
            for idx, sym in enumerate(facts.symbols):
                if sym.kind != "method" or sym.owner or sym.parent <= 0 or sym.name in ("__init__", "constructor"):
                    continue
                if facts.symbols[sym.parent].kind not in CLASS_LIKE or not facts.symbols[sym.parent].bases:
                    continue
                for base in self.bases(path, sym.parent, 0):
                    if base.tag != "sym":
                        continue
                    hit = self.class_member(base.path, base.idx, sym.name, 0, set(), CALL)
                    if hit is None or hit.tag != "sym" or self.sym(hit.path, hit.idx).kind != "method":
                        continue
                    dst = self._pick_overload(hit, sym.arity)
                    conf = EXACT if hit.path == path else IMPORT
                    add((path, idx), (hit.path, dst), "overrides", conf, "same-name-in-base", sym.name_line)

    def _go_structural_edges(self, add) -> None:
        """Go interfaces are satisfied implicitly, so compare method sets.

        Only names and parameter counts are compared, not full types, which is
        why these edges carry the lowest confidence.
        """
        interfaces = []
        types: dict[tuple[str, str], dict[str, tuple[str, int]]] = {k: v for k, v in self.go_methods.items() if v}
        for (folder, _), scope in self.go_scope.items():
            for name, (path, idx) in scope.items():
                if self.sym(path, idx).kind == "interface":
                    methods = {n: (path, i[0]) for n, i in self.children[path][idx].items()}
                    if methods and not self.sym(path, idx).bases:
                        interfaces.append((folder, name, path, idx, methods))
        for _, _, ipath, iidx, methods in interfaces:
            for (folder, owner), have in types.items():
                if not methods.keys() <= have.keys():
                    continue
                if any(self.sym(*have[n]).arity != self.sym(*methods[n]).arity for n in methods):
                    continue
                packages = [s for (f, _), s in self.go_scope.items() if f == folder and owner in s]
                if not packages:
                    continue
                src = packages[0][owner]
                add(src, (ipath, iidx), "implements", NAME, "structural-match", self.sym(*src).name_line)
                for n, method in methods.items():
                    add(have[n], method, "overrides", NAME, "structural-match", self.sym(*have[n]).name_line)
