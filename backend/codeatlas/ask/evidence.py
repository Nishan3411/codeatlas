"""Citations that are checked against the indexed source before being shown."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field

from ..repository import Repository


@dataclass(frozen=True)
class Citation:
    path: str
    line: int
    text: str  # the cited line, as stored in the index


@dataclass
class Statement:
    text: str
    citations: list[Citation]
    confidence: str | None = None

    def to_dict(self) -> dict:
        return asdict(self)


@dataclass
class Section:
    title: str
    statements: list[Statement] = field(default_factory=list)

    def to_dict(self) -> dict:
        return {"title": self.title, "statements": [s.to_dict() for s in self.statements]}


class Ledger:
    """Creates citations and refuses the ones that do not hold up."""

    def __init__(self, repo: Repository):
        self.repo = repo
        self.checked = 0
        self.rejected = 0

    def cite(self, path: str, line: int, expect: str | None = None) -> Citation | None:
        """None unless the line exists, is not blank and contains ``expect``."""
        self.checked += 1
        text = self.repo.line(path, line)
        if text is None or not text.strip() or (expect and expect not in text):
            self.rejected += 1
            return None
        return Citation(path, line, text.strip()[:240])

    def definition(self, sym: dict) -> Citation | None:
        named = sym["kind"] != "module" and sym["name"] != "default"
        if sym["kind"] == "module":  # a file: cite its first line of content
            for number, text in enumerate(self.repo.source_lines(sym["path"])[:50], 1):
                if text.strip():
                    return self.cite(sym["path"], number)
            return None
        return self.cite(sym["path"], sym["name_line"], sym["name"] if named else None)

    def add(self, section: Section, text: str, citations: list[Citation | None], confidence: str | None = None) -> bool:
        """A statement without a single valid citation is not made at all."""
        good = [c for c in citations if c is not None]
        if not good:
            return False
        section.statements.append(Statement(text, good, confidence))
        return True
