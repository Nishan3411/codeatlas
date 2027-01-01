"""Works out what a question wants and what it is about."""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from ..repository import Repository
from ..search.tokens import STOPWORDS, split_identifier

_IMPACT = re.compile(
    r"\b(affect(s|ed|ing)?|impact(s|ed)?|break(s|ing)?|blast radius|ripple|side effects?)\b"
    r"|\b(depend(s|ents?|encies)?)\s+(up)?on\b|\bdependents\b"
    r"|\bif (i|we|you|someone) (were to )?(chang|modif|edit|remov|delet|renam|refactor|replac|touch)\w*",
    re.I,
)
_CALLERS = re.compile(
    r"\bwho (calls|uses)\b|\bwhat (calls|uses)\b|\bcallers? of\b|\b(is|are|gets?) (\S+ )?(used|called|invoked|referenced)\b|\bused by\b|\busages? of\b",
    re.I,
)
_EXPLAIN = re.compile(
    r"\bhow (does|do|is|are|did)\b|\bexplain\b|\bwhat (does|do|is|are)\b|\bdescribe\b|\bwalk me through\b|\bwhy\b|\bsummar",
    re.I,
)

# Words that phrase the request and say nothing about the subject.
_FILLER = STOPWORDS | set(
    "affect affected affects affecting impact impacted impacts break breaks breaking blast radius change changes changed changing "
    "modify modified edit edited remove removed delete rename refactor replace touch files file functions function classes modules "
    "module parts part places place codebase repository repo project app application system depend depends dependent dependents dependency dependencies upon explain describe "
    "tell me about work works working walk through who whom calls call called callers caller uses use used usage usages invoked referenced "
    "located live lives responsible logic all any some please would could should might may will else need needs want know see list give "
    "someone were them they these those also have has been being summary summarize overview does actually exactly currently get gets".split()
)
_IDENTIFIER = re.compile(
    r"`([^`]{2,120})`|\b([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+)\b|\b([a-z]+[A-Z]\w*|[A-Z][a-z0-9]+[A-Z]\w*|\w+_\w+)\b"
)
_PATH = re.compile(r"(?<![\w/])([\w@.-]+(?:/[\w@.\[\]-]+)*\.(?:py|pyi|jsx?|tsx?|mjs|cjs|go|java))\b")


@dataclass
class Question:
    text: str
    topic: str
    intents: list[str]
    anchors: list[dict] = field(default_factory=list)  # symbols named outright
    about_users: bool = False  # asks who uses something, not what it does


def understand(repo: Repository, text: str) -> Question:
    intents = []
    if not _IMPACT.search(text) or re.search(
        r"\b(where|which|find|locate|show)\b.*\b(implement|defin|handl|locat|live|happen|is|are)", text, re.I
    ):
        intents.append("locate")
    if _EXPLAIN.search(text) and not re.search(r"\bwhat (is|are) (affected|impacted)", text, re.I):
        intents.append("explain")
    if _IMPACT.search(text) or _CALLERS.search(text):
        intents.append("impact")

    anchors: list[dict] = []
    remainder = text
    for m in _PATH.finditer(text):
        hits = [f for f in repo.files() if f["path"] == m.group(1) or f["path"].endswith("/" + m.group(1))]
        if len(hits) == 1:
            anchors.append(repo.file_symbols(hits[0]["path"])[0])
            remainder = remainder.replace(m.group(0), " ")
    for m in _IDENTIFIER.finditer(remainder):
        name = next(g for g in m.groups() if g).strip().rstrip("()")
        found = [s for s in repo.find_symbols(name) if not s["is_test"]] if re.fullmatch(r"[\w.]+", name) else []
        anchors += found[:3]
    seen: set[int] = set()
    anchors = [a for a in anchors if not (a["id"] in seen or seen.add(a["id"]))][:4]

    words = [
        w for w in re.findall(r"[^\W_][\w]*", remainder) if len(split_identifier(w)) > 1 or w.lower() not in _FILLER
    ]
    return Question(text, " ".join(dict.fromkeys(words)), intents or ["locate"], anchors, bool(_CALLERS.search(text)))
