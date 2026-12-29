"""Turns an import as written into a file (or package) of the repository.

Every language spells this differently, so each has its own small resolver.
All of them answer one of: a path in the repo, a directory-like package, or
"external", which matters as much as a hit: knowing that ``requests.get`` is
not ours is what stops it from being linked to some local ``get``.
"""

from __future__ import annotations

import json
import posixpath
import re
from collections import defaultdict

from .lang.ir import FileFacts

JS_EXTENSIONS = (".ts", ".tsx", ".d.ts", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts")
CONFIG_FILES = ("go.mod", "package.json", "tsconfig.json", "jsconfig.json")


def _dirname(path: str) -> str:
    return posixpath.dirname(path)


def _common_prefix(a: str, b: str) -> int:
    n = 0
    for x, y in zip(a.split("/"), b.split("/"), strict=False):
        if x != y:
            break
        n += 1
    return n


def nearest(paths: list[str], origin: str) -> str:
    return max(paths, key=lambda p: (_common_prefix(p, origin), -len(p), p))


def loads_jsonc(raw: str) -> dict:
    """tsconfig allows comments and trailing commas."""
    out, i, in_str = [], 0, False
    while i < len(raw):
        c = raw[i]
        if in_str:
            out.append(c)
            if c == "\\" and i + 1 < len(raw):
                out.append(raw[i + 1])
                i += 1
            elif c == '"':
                in_str = False
        elif c == '"':
            in_str = True
            out.append(c)
        elif raw.startswith("//", i):
            i = raw.find("\n", i)
            if i < 0:
                break
            continue
        elif raw.startswith("/*", i):
            i = raw.find("*/", i)
            if i < 0:
                break
            i += 2
            continue
        else:
            out.append(c)
        i += 1
    try:
        data = json.loads(re.sub(r",(\s*[}\]])", r"\1", "".join(out)))
    except (ValueError, RecursionError):
        return {}
    return data if isinstance(data, dict) else {}


class PythonModules:
    def __init__(self, files: dict[str, FileFacts]):
        self.files = {p for p, f in files.items() if f.lang == "python"}
        self.by_name: dict[str, list[str]] = defaultdict(list)
        self.roots: set[str] = set()  # top-level names that belong to the repo
        for path in sorted(self.files):
            stem = path.removesuffix("/__init__.py") if path.endswith("/__init__.py") else path.rsplit(".", 1)[0]
            parts = stem.split("/")
            top = len(parts) - 1
            while top > 0 and "/".join(parts[:top]) + "/__init__.py" in self.files:
                top -= 1
            names = {".".join(parts[top:]), ".".join(parts)}
            if "src" in parts[:-1]:
                names.add(".".join(parts[parts.index("src") + 1 :]))
            for name in names:
                if name:
                    self.by_name[name].append(path)
                    self.roots.add(name.split(".")[0])

    def absolute(self, dotted: str, origin: str) -> str | None:
        hits = self.by_name.get(dotted)
        return nearest(hits, origin) if hits else None

    def is_package_prefix(self, dotted: str) -> bool:
        prefix = dotted + "."
        return any(n.startswith(prefix) for n in self.by_name)

    def relative_dir(self, module: str, origin: str) -> str | None:
        """Path (without extension) that ``.a.b`` points at from ``origin``."""
        dots = len(module) - len(module.lstrip("."))
        base = _dirname(origin)
        for _ in range(dots - 1):
            if not base:
                return None
            base = _dirname(base)
        rest = module[dots:].replace(".", "/")
        return posixpath.join(base, rest) if rest else base

    def file_at(self, stem: str) -> str | None:
        for candidate in (f"{stem}.py", f"{stem}/__init__.py" if stem else "__init__.py", f"{stem}.pyi"):
            if candidate in self.files:
                return candidate
        return None


class JavaScriptModules:
    def __init__(self, files: dict[str, FileFacts], configs: dict[str, str]):
        self.files = {p for p, f in files.items() if f.lang in ("javascript", "typescript", "tsx")}
        self.aliases: dict[str, list[tuple[str, str, list[str]]]] = {}  # config dir -> patterns
        self.packages: dict[str, str] = {}
        for path, raw in sorted(configs.items()):
            name = posixpath.basename(path)
            if name == "package.json":
                pkg = loads_jsonc(raw).get("name")
                if isinstance(pkg, str) and _dirname(path):
                    self.packages[pkg] = _dirname(path)
            elif name in ("tsconfig.json", "jsconfig.json"):
                patterns = self._paths(path, configs, 0)
                if patterns:
                    self.aliases.setdefault(_dirname(path), patterns)

    def _paths(self, path: str, configs: dict[str, str], depth: int) -> list[tuple[str, str, list[str]]]:
        data = loads_jsonc(configs.get(path, ""))
        options = data.get("compilerOptions")
        options = options if isinstance(options, dict) else {}
        here = _dirname(path)
        base = posixpath.normpath(posixpath.join(here, str(options.get("baseUrl", "."))))
        base = "" if base == "." else base
        out = []
        paths = options.get("paths")
        for pattern, targets in paths.items() if isinstance(paths, dict) else []:
            if isinstance(targets, list):
                head, _, tail = pattern.partition("*")
                out.append((head, tail, [posixpath.join(base, str(t)) for t in targets]))
        if "baseUrl" in options:
            out.append(("", "", [posixpath.join(base, "*")]))
        parent = data.get("extends")
        if not out and isinstance(parent, str) and parent.startswith(".") and depth < 4:
            target = posixpath.normpath(posixpath.join(here, parent))
            out = self._paths(target if target.endswith(".json") else target + ".json", configs, depth + 1)
        return out

    def _file(self, base: str) -> str | None:
        base = posixpath.normpath(base)
        if base.startswith(".."):
            return None
        if base in self.files:
            return base
        stem = re.sub(r"\.(js|jsx|mjs|cjs)$", "", base)  # TS sources are imported as .js
        for candidate in dict.fromkeys((base, stem)):
            for ext in JS_EXTENSIONS:
                if candidate + ext in self.files:
                    return candidate + ext
        for ext in JS_EXTENSIONS:
            if f"{base}/index{ext}" in self.files:
                return f"{base}/index{ext}"
        return None

    def resolve(self, spec: str, origin: str) -> str | None:
        spec = spec.split("?")[0].split("!")[-1]
        if spec.startswith("."):
            return self._file(posixpath.join(_dirname(origin), spec))
        here = _dirname(origin)
        while True:
            for head, tail, targets in self.aliases.get(here, []):
                if spec.startswith(head) and spec.endswith(tail):
                    star = spec[len(head) : len(spec) - len(tail) if tail else None]
                    for target in targets:
                        hit = self._file(target.replace("*", star, 1))
                        if hit:
                            return hit
            if not here:
                break
            here = _dirname(here)
        for name, folder in self.packages.items():  # monorepo workspaces
            if spec == name:
                return self._file(f"{folder}/src") or self._file(folder) or self._file(f"{folder}/lib")
            if spec.startswith(name + "/"):
                rest = spec[len(name) + 1 :]
                source = re.sub(r"^(lib|dist|build)/", "src/", rest)  # built output is not in git
                return self._file(f"{folder}/{rest}") or self._file(f"{folder}/{source}")
        return None


class GoModules:
    def __init__(self, files: dict[str, FileFacts], configs: dict[str, str]):
        self.dirs: dict[str, list[str]] = defaultdict(list)
        for path, facts in sorted(files.items()):
            if facts.lang == "go":
                self.dirs[_dirname(path)].append(path)
        self.modules: list[tuple[str, str]] = []
        for path, raw in configs.items():
            if posixpath.basename(path) == "go.mod":
                m = re.search(r"^module\s+\"?([^\s\"]+)", raw, re.M)
                if m:
                    self.modules.append((m.group(1), _dirname(path)))
        self.modules.sort(key=lambda m: -len(m[0]))

    def resolve(self, import_path: str) -> str | None:
        for module, folder in self.modules:
            if import_path == module or import_path.startswith(module + "/"):
                target = posixpath.normpath(posixpath.join(folder, import_path[len(module) + 1 :]))
                target = "" if target == "." else target
                return target if target in self.dirs else None
        return None


class JavaModules:
    def __init__(self, files: dict[str, FileFacts]):
        self.packages: dict[str, dict[str, tuple[str, int]]] = defaultdict(dict)
        for path, facts in sorted(files.items()):
            if facts.lang != "java":
                continue
            for idx, sym in enumerate(facts.symbols):
                if sym.parent == 0:
                    self.packages[facts.package].setdefault(sym.name, (path, idx))

    def find(self, fqn: str) -> tuple[str, int, list[str]] | None:
        """Longest package match, then the class, then any nested names."""
        parts = fqn.split(".")
        for cut in range(len(parts) - 1, -1, -1):
            hit = self.packages.get(".".join(parts[:cut]), {}).get(parts[cut])
            if hit:
                return (*hit, parts[cut + 1 :])
        return None
