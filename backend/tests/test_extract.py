"""What each extractor pulls out of one file."""

import textwrap

import pytest

from codeatlas.lang import extract, spec_for


def symbols(source: str, path: str) -> dict[str, tuple]:
    facts = extract(textwrap.dedent(source).lstrip("\n").encode(), path)
    return {s.qualname: s for s in facts.symbols[1:]}


def test_python_symbols_positions_and_docs():
    found = symbols(
        '''
        @cached
        def outer(a, *, b: int = 1) -> str:
            """Does it.

            More.
            """
            def inner():
                pass
            return inner

        class Repo(Base):
            limit = 3
            async def load(self): ...

        def _hidden(): ...
        ''',
        "pkg/m.py",
    )
    outer = found["outer"]
    assert (outer.kind, outer.start_line, outer.name_line, outer.end_line) == ("function", 1, 2, 9)
    assert outer.doc.startswith("Does it.") and "b: int = 1" in outer.signature
    assert found["outer.inner"].kind == "function"
    assert (found["Repo.load"].kind, found["Repo.load"].arity) == ("method", 0)
    assert found["Repo"].exported and not found["_hidden"].exported


def test_typescript_symbols():
    found = symbols(
        """
        /** Talks to the API. */
        export class Client {
          private retry = (n: number) => n;
          get(path: string): string { return path; }
        }
        export interface Options { url: string }
        export const make = () => new Client();
        function hidden() {}
        enum Color { Red }
        type Id = string;
        """,
        "a.ts",
    )
    assert found["Client"].doc == "Talks to the API."
    assert {n: s.kind for n, s in found.items()} == {
        "Client": "class",
        "Client.retry": "method",
        "Client.get": "method",
        "Options": "interface",
        "make": "function",
        "hidden": "function",
        "Color": "enum",
        "Id": "type",
    }
    assert found["make"].exported and not found["hidden"].exported


def test_jsx_component_is_a_reference():
    facts = extract(b"import { Row } from './row';\nexport const App = () => <Row a={1} />;\n", "a.jsx")
    assert any(r.kind == "use" and r.expr == ["n", "Row"] and r.line == 2 for r in facts.refs)


def test_go_symbols_and_method_owner():
    found = symbols(
        """
        package store

        // Store keeps things.
        type Store struct{ n int }

        // Load reads one.
        func (s *Store) Load(key string) error { return nil }

        type Loader interface{ Load(key string) error }

        func New() *Store { return &Store{} }
        """,
        "store/store.go",
    )
    assert found["Store.Load"].owner == "Store" and found["Store.Load"].doc == "Load reads one."
    assert found["Loader"].kind == "interface" and found["New"].returns == "*Store"


def test_java_nested_types_and_constructor():
    found = symbols(
        """
        package com.x;
        public class A {
          public A(int n) {}
          static class B { void run(String s) {} }
          enum C { ONE }
        }
        """,
        "src/main/java/com/x/A.java",
    )
    assert {"A", "A.A", "A.B", "A.B.run", "A.C"} <= found.keys()
    assert found["A.B.run"].arity == 1


@pytest.mark.parametrize("path", ["a.py", "a.ts", "a.tsx", "a.js", "a.go", "A.java"])
@pytest.mark.parametrize(
    "source", [b"", b"\xff\xfe\x00broken", b"def class ((( {{{ '", "\ufeffx = 1\n".encode(), b"\n" * 5]
)
def test_broken_input_does_not_raise(path, source):
    facts = extract(source, path)
    assert facts.symbols[0].kind == "module"


def test_deep_nesting_is_handled_or_reported(workspace):
    """Pathological input must cost one file, not the whole index."""
    report = workspace.index({"deep.py": "x = " + "(" * 3000 + "1" + ")" * 3000 + "\n", "ok.py": "def fine(): ...\n"})
    assert "ok.py" in {f["path"] for f in workspace.open().files()}
    assert report.stats["files"] >= 1


def test_unknown_extensions_are_ignored():
    assert spec_for("a.rs") is None and spec_for("README.md") is None
