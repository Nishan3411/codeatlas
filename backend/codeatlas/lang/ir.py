"""Language-neutral intermediate representation produced by every extractor.

The extractors know tree-sitter grammars and nothing about the rest of the
repository. The resolver knows the repository and nothing about grammars. This
module is the contract between them, and it is what gets persisted per file so
that an unchanged file never has to be parsed again.

Expressions are small nested lists (JSON friendly) that keep only what name
resolution needs:

    ["n", "login"]              a bare name
    ["o", "store"]              a bare name known to be declared outside the function
    ["a", expr, "login"]        attribute access on expr
    ["c", expr]                 the result of calling expr
    ["t", "models.User"]        a value whose declared type is written that way
    ["s"]                       self / this / the Go receiver
    ["u"]                       super
    ["e"]                       a value of a built-in type (string, list, class literal)
    ["x"]                       something we do not model (subscript, conditional...)
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field

Expr = list

UNKNOWN: Expr = ["x"]
BUILTIN: Expr = ["e"]
SELF: Expr = ["s"]
SUPER: Expr = ["u"]

# Bump when extraction output changes, so cached facts are not reused, or when the
# resolver changes, so existing indexes are resolved again.
EXTRACTOR_VERSION = 2


@dataclass(slots=True)
class Symbol:
    kind: str  # module class interface enum type object function method variable
    name: str
    qualname: str
    parent: int  # index into FileFacts.symbols, -1 for the module itself
    start_line: int  # 1-based, inclusive
    end_line: int
    name_line: int
    signature: str = ""
    doc: str = ""
    exported: bool = True
    decorators: list[str] = field(default_factory=list)
    bases: list[Expr] = field(default_factory=list)
    returns: str | None = None
    arity: int = -1
    # Go declares methods outside their type, possibly in another file.
    owner: str = ""
    # Local variables for functions, attributes for classes: name -> candidate exprs
    vars: dict[str, list[Expr]] = field(default_factory=dict)


@dataclass(slots=True)
class Import:
    module: str  # as written: ".auth", "react", "github.com/x/y", "java.util"
    name: str | None  # None = the module itself, "*" = wildcard
    alias: str  # local binding ("" for wildcard and side-effect imports)
    line: int
    static: bool = False  # Java static import


@dataclass(slots=True)
class Ref:
    scope: int  # symbol index the reference occurs in
    kind: str  # call | new | inherit | implement | decorate | use
    expr: Expr
    line: int
    argc: int = -1


@dataclass(slots=True)
class FileFacts:
    lang: str
    package: str = ""
    symbols: list[Symbol] = field(default_factory=list)
    imports: list[Import] = field(default_factory=list)
    refs: list[Ref] = field(default_factory=list)
    # JS/TS: exported name -> local expr, or ["from", module, name]
    exports: dict[str, Expr] = field(default_factory=dict)
    star_exports: list[str] = field(default_factory=list)
    parse_errors: int = 0

    def to_dict(self) -> dict:
        return asdict(self)

    @classmethod
    def from_dict(cls, d: dict) -> FileFacts:
        return cls(
            lang=d["lang"],
            package=d["package"],
            symbols=[Symbol(**s) for s in d["symbols"]],
            imports=[Import(**i) for i in d["imports"]],
            refs=[Ref(**r) for r in d["refs"]],
            exports=d["exports"],
            star_exports=d["star_exports"],
            parse_errors=d["parse_errors"],
        )


def root_name(expr: Expr) -> str | None:
    """The leftmost bare name of an expression, if it has one."""
    while expr[0] in ("a", "c"):
        expr = expr[1]
    return expr[1] if expr[0] in ("n", "o") else None


def expr_text(expr: Expr) -> str:
    tag = expr[0]
    if tag in ("n", "o", "t"):
        return expr[1]
    if tag == "a":
        return f"{expr_text(expr[1])}.{expr[2]}"
    if tag == "c":
        return f"{expr_text(expr[1])}()"
    return {"s": "self", "u": "super"}.get(tag, "?")
