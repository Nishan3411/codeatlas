"""Symbol resolution, one rule at a time, and the labelled fixtures as a whole."""

import importlib.util
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture(scope="module")
def ground_truth():
    spec = importlib.util.spec_from_file_location("callgraph_eval", ROOT / "eval/callgraph_eval.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.parametrize("language", ["python", "typescript", "go", "java"])
def test_ground_truth_fixtures(ground_truth, language):
    """The contract of the confidence levels: only `name` edges may be wrong."""
    result = ground_truth.score(ROOT / "eval/callgraph" / language)
    for level in ("exact", "import"):
        good, total = result["levels"][level]
        assert good == total, result["wrong"]
    assert result["found"] / result["labelled"] >= 0.9, result["missed"]


def test_local_definition_beats_import(resolve):
    edges = resolve(
        {"a.py": "from b import run\ndef go():\n    def run(): ...\n    run()\n", "b.py": "def run(): ...\n"}
    )
    assert ("calls", "a.py::go", "a.py::go.run") in edges
    assert ("calls", "a.py::go", "b.py::run") not in edges


def test_parameter_shadows_a_module_function(resolve):
    edges = resolve({"a.py": "def run(): ...\ndef go(run):\n    run()\n"})
    assert not [k for k in edges if k[0] == "calls"]


def test_reexport_chain_and_alias(resolve):
    edges = resolve(
        {
            "pkg/__init__.py": "from .deep import thing as public\n",
            "pkg/deep/__init__.py": "from .core import thing\n",
            "pkg/deep/core.py": "def thing(): ...\n",
            "use.py": "import pkg\ndef go():\n    pkg.public()\n",
        }
    )
    assert edges[("calls", "use.py::go", "pkg/deep/core.py::thing")].confidence == "import"


def test_circular_imports_terminate(resolve):
    assert resolve({"a.py": "from b import x\nx()\n", "b.py": "from a import x\nx()\n"}) is not None


def test_diamond_super_uses_a_base_not_itself(resolve):
    edges = resolve({"a.py": "class A:\n    def f(self): ...\nclass B(A):\n    def f(self):\n        super().f()\n"})
    assert edges[("calls", "a.py::B.f", "a.py::A.f")].confidence == "exact"
    assert edges[("overrides", "a.py::B.f", "a.py::A.f")]


def test_conflicting_assignments_make_the_type_unknown(resolve):
    edges = resolve(
        {
            "a.py": """
            class A:
                def ping(self): ...
            class B:
                def ping(self): ...
            def go(flag):
                x = A()
                if flag:
                    x = B()
                x.ping()
            """
        }
    )
    hits = {k[2]: e.confidence for k, e in edges.items() if k[0] == "calls"}
    assert hits == {"a.py::A.ping": "name", "a.py::B.ping": "name"}


def test_name_only_needs_few_candidates(resolve):
    many = {f"m{i}.py": f"class C{i}:\n    def handle(self): ...\n" for i in range(5)}
    edges = resolve({**many, "use.py": "def go(x):\n    x.handle()\n"})
    assert not [k for k in edges if k[0] == "calls"]


def test_common_method_names_are_never_guessed(resolve):
    edges = resolve({"a.py": "class Cache:\n    def get(self, k): ...\ndef go(d):\n    d.get('x')\n"})
    assert not [k for k in edges if k[0] == "calls"]


def test_builtin_globals_are_external(resolve):
    edges = resolve({"a.js": "class P { parse(x) {} }\nfunction go(s) { return JSON.parse(s); }\n"})
    assert not [k for k in edges if k[0] == "calls"]


def test_tsconfig_paths_with_comments(resolve):
    edges = resolve(
        {"src/lib/a.ts": "export function f() {}\n", "src/b.ts": "import { f } from '~/lib/a';\nf();\n"},
        {"tsconfig.json": '{ /* c */ "compilerOptions": {"baseUrl": ".", "paths": {"~/*": ["src/*"]}, } }'},
    )
    assert ("calls", "src/b.ts::b.ts", "src/lib/a.ts::f") in edges


def test_go_structural_interface_is_low_confidence(resolve):
    edges = resolve(
        {
            "s/a.go": "package s\ntype L interface{ Load(k string) }\n",
            "s/b.go": "package s\ntype M struct{}\nfunc (m M) Load(k string) {}\n",
        },
        {"go.mod": "module x.com/m\n"},
    )
    assert edges[("implements", "s/b.go::M", "s/a.go::L")].confidence == "name"


def test_go_package_name_before_and_after_shadowing(resolve):
    edges = resolve(
        {
            "store/s.go": "package store\ntype S struct{}\nfunc New() *S { return &S{} }\nfunc (s *S) Go() {}\n",
            "main.go": 'package main\nimport "x.com/m/store"\nfunc main() {\n\tstore := store.New()\n\tstore.Go()\n}\n',
        },
        {"go.mod": "module x.com/m\n"},
    )
    assert ("calls", "main.go::main", "store/s.go::New") in edges
    assert ("calls", "main.go::main", "store/s.go::S.Go") in edges


def test_java_overload_is_picked_by_arity(resolve):
    edges = resolve({"A.java": "class A {\n void f(int a) {}\n void f(int a, int b) {}\n void g() { f(1, 2); }\n}\n"})
    call = next(e for k, e in edges.items() if k[0] == "calls")
    assert call.lines == [4]
    assert call.dst == ("A.java", 3)  # 0 file, 1 class, 2 f(a), 3 f(a, b)
