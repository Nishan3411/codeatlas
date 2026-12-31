"""Answers a question about a repository from its index.

Retrieval and impact analysis are the same for both answerers. The local one
fills sentence templates from the graph; the Claude one writes prose from the
same evidence (see llm.py). Both go through the citation ledger, so neither can
point at a line that does not exist.
"""

from __future__ import annotations

import time
from dataclasses import dataclass

from .. import impact
from ..docs import first_sentence
from ..repository import Repository, brief
from ..search.engine import SearchEngine
from ..search.tokens import split_identifier
from ..store.graph import CONFIDENCE_NAMES
from .evidence import Citation, Ledger, Section
from .question import Question, understand

MAX_PRIMARY_FILES = 6
MAX_AFFECTED = 12
RELATION_TEXT = {
    "calls": "calls",
    "may-call": "may call, through dynamic dispatch,",
    "instantiates": "creates",
    "inherits": "extends",
    "implements": "implements",
    "overrides": "overrides",
    "decorates": "is decorated with",
    "uses": "refers to",
    "imports": "imports",
}


@dataclass
class Evidence:
    question: Question
    primary: list[dict]  # [{path, score, symbols: [...]}], best first
    impact: dict | None


def gather(repo: Repository, engine: SearchEngine, key: str, text: str) -> Evidence:
    q = understand(repo, text)
    primary = _primary(repo, engine, key, q)
    result = None
    if "impact" in q.intents and primary:
        targets = [s["id"] for s in q.anchors] or [s["id"] for f in primary for s in f["symbols"]]
        result = impact.analyse(repo, targets)
    return Evidence(q, primary, result)


def _primary(repo: Repository, engine: SearchEngine, key: str, q: Question) -> list[dict]:
    """The files that implement the topic, with the relevant symbols of each."""
    if q.anchors:
        files: dict[str, dict] = {}
        for s in q.anchors:
            files.setdefault(s["path"], {"path": s["path"], "score": 1.0, "symbols": []})["symbols"].append(s)
        return list(files.values())
    if not q.topic:
        return []
    hits = engine.search(repo, key, q.topic, limit=60, tests=False)
    symbols = repo.symbols([h.symbol_id for h in hits])
    grouped: dict[str, list] = {}
    for h in hits:
        grouped.setdefault(symbols[h.symbol_id]["path"], []).append((h.score, symbols[h.symbol_id]))
    topic = {_stem(w) for w in split_identifier(q.topic)}
    files_out = []
    for path, items in grouped.items():
        # Several good hits in one file are worth more than one, with
        # diminishing returns so that a large file cannot win on size.
        score = sum(s * 0.5**i for i, (s, _) in enumerate(items))
        path_words = {_stem(w) for w in split_identifier(path.rsplit(".", 1)[0])}
        if topic:
            score *= 1 + len(topic & path_words) / len(topic)
        files_out.append({"path": path, "score": round(score, 4), "symbols": [s for _, s in items]})
    files_out.sort(key=lambda f: (-f["score"], f["path"]))
    best = files_out[0]["score"] if files_out else 0
    kept = [f for f in files_out if f["score"] >= 0.45 * best][:MAX_PRIMARY_FILES]
    for f in kept:
        f["symbols"] = _representatives(repo, f["path"], f["symbols"])
    return kept


def _representatives(repo: Repository, path: str, hits: list[dict], limit: int = 4) -> list[dict]:
    """The symbols that stand for a file: code first, no member next to its class."""
    picked = [s for s in hits if s["kind"] not in ("module", "variable")]
    if len(picked) < 2 and any(s["kind"] == "module" for s in hits):
        # The file matched as a whole, so its public top level is the answer.
        known = {s["id"] for s in picked}
        top = [s for s in repo.file_symbols(path) if s["kind"] in ("function", "class", "object", "interface")]
        picked += [
            s
            for s in top
            if s["exported"] and s["id"] not in known and s["parent_id"] == repo.file_symbols(path)[0]["id"]
        ]
    picked = picked or hits
    chosen = {s["id"] for s in picked[:limit]}
    return [s for s in picked[:limit] if s["parent_id"] not in chosen]


def _stem(word: str) -> str:
    """Crude on purpose: enough for authentication ~ authenticate, users ~ user."""
    for suffix in (
        "ations",
        "ation",
        "ators",
        "ator",
        "ating",
        "ated",
        "ates",
        "ate",
        "ings",
        "ing",
        "ies",
        "ed",
        "es",
        "s",
    ):
        if word.endswith(suffix) and len(word) - len(suffix) >= 4:
            return word[: -len(suffix)]
    return word


# -- the local answerer ----------------------------------------------------


def local_answer(repo: Repository, ev: Evidence) -> dict:
    ledger = Ledger(repo)
    sections = []
    if ev.primary:
        sections.append(_where(repo, ledger, ev))
    if "explain" in ev.question.intents or ("locate" in ev.question.intents and ev.impact is None):
        sections.append(_how(repo, ledger, ev))
    if ev.question.about_users and ev.question.anchors:
        sections += _users(repo, ledger, ev)
    elif ev.impact is not None:
        sections += _affected(ledger, ev.impact)
    return _package(ev, [s for s in sections if s.statements], ledger, "local")


def _where(repo: Repository, ledger: Ledger, ev: Evidence) -> Section:
    named = bool(ev.question.anchors)
    section = Section("What you named" if named else "Where it is implemented")
    for f in ev.primary:
        for s in f["symbols"]:
            what = (
                f"The file `{s['path']}`"
                if s["kind"] == "module"
                else f"`{s['qualname']}` is {_article(s['kind'])} in `{s['path']}`"
            )
            doc = first_sentence(s["doc"]) if s["doc"] else ""
            if doc:
                text = f"{what}. Its author describes it as: \u201c{doc}\u201d"
            elif s["kind"] == "module":
                text = f"{what} matches the topic."
            else:
                text = f"{what}."
            ledger.add(section, text, [ledger.definition(s)])
    return section


def _article(kind: str) -> str:
    return f"{'an' if kind[0] in 'aeiou' else 'a'} {kind}"


def _how(repo: Repository, ledger: Ledger, ev: Evidence) -> Section:
    """What the main symbols do, told through the calls they make."""
    section = Section("How it works")
    main = [s for f in ev.primary for s in f["symbols"] if s["kind"] != "module"][:5]
    for s in main:
        inner = [s["id"], *repo.descendants(s["id"])] if s["kind"] in impact.CONTAINERS else [s["id"]]
        edges = repo.graph.outgoing(inner, ["calls", "instantiates", "inherits"], min_confidence=1)
        edges = [e for e in edges if e.dst not in inner]
        targets = repo.symbols([e.dst for e in edges])
        # Source order reads like the function does.
        edges.sort(key=lambda e: (e.kind != "inherits", e.lines[0]))
        for e in edges[:6]:
            dst = targets[e.dst]
            source = s if e.src == s["id"] else repo.symbol(e.src)
            doc = first_sentence(dst["doc"], 120) if dst["doc"] else ""
            tail = f": \u201c{doc}\u201d" if doc else ""
            ledger.add(
                section,
                f"`{source['qualname']}` {RELATION_TEXT[e.kind]} `{dst['qualname']}` from `{dst['path']}`{tail}",
                [_reference(ledger, source["path"], e.lines, dst["name"])],
                "exact" if e.confidence == 2 else "import",
            )
    return section


def _users(repo: Repository, ledger: Ledger, ev: Evidence) -> list[Section]:
    """Every place that refers to what was named: use before mere imports, the certain ones first."""
    code, tests = Section("Who uses it"), Section("Tests that use it")
    ids = [s["id"] for s in ev.question.anchors]
    names = {s["id"]: s for s in ev.question.anchors}
    edges = [e for e in repo.graph.incoming(ids) if e.src not in names]
    users = repo.symbols([e.src for e in edges])
    edges.sort(key=lambda e: (e.kind == "imports", -e.confidence, users[e.src]["path"], e.lines[0]))
    for e in edges:
        user, section = users[e.src], tests if users[e.src]["is_test"] else code
        if len(section.statements) >= (8 if user["is_test"] else MAX_AFFECTED):
            continue
        who = f"`{user['path']}`" if user["kind"] == "module" else f"`{user['qualname']}` in `{user['path']}`"
        ledger.add(
            section,
            f"{who} {RELATION_TEXT.get(e.kind, 'uses')} `{names[e.dst]['qualname']}`.",
            [_reference(ledger, user["path"], e.lines, names[e.dst]["name"])],
            CONFIDENCE_NAMES[e.confidence],
        )
    return [code, tests]


def _reference(ledger: Ledger, path: str, lines, name: str) -> Citation | None:
    """Prefer a line that spells the name; an import alias may hide it."""
    for line in lines[:5]:
        text = ledger.repo.line(path, line)
        if text and name in text:
            return ledger.cite(path, line, name)
    return ledger.cite(path, lines[0]) if lines else None


def _affected(ledger: Ledger, result: dict) -> list[Section]:
    out = []
    for title, key, limit in (
        ("Files affected by a change", "files", MAX_AFFECTED),
        ("Tests that exercise it", "tests", 8),
    ):
        section = Section(title)
        for f in result[key][:limit]:
            steps = (
                "directly" if f["depth"] == 1 else f"through {f['depth'] - 1} other step{'s' if f['depth'] > 2 else ''}"
            )
            more = f", with {f['symbols']} affected symbols in total" if f["symbols"] > 1 else ""
            ledger.add(
                section,
                f"`{f['path']}` {RELATION_TEXT.get(f['relation'], 'uses')} `{f['via']}`, reached {steps}{more}.",
                [_reference(ledger, f["path"], [f["line"]], f["via"].rsplit(".", 1)[-1])],
                f["confidence"],
            )
        out.append(section)
    return out


def _package(ev: Evidence, sections: list[Section], ledger: Ledger, engine_name: str) -> dict:
    notes = []
    if not ev.primary:
        notes.append("Nothing in the index matches this question. Try naming a function, class or file.")
    if ev.impact:
        s = ev.impact["summary"]
        shown = min(len(ev.impact["files"]), MAX_AFFECTED)
        notes.append(
            f"The graph finds {_count(s['files'], 'affected source file')} and {_count(s['test_files'], 'test file')}"
            + (f"; the {shown} most certain are listed." if s["files"] > shown else ".")
        )
        notes.append(
            f"As an upper bound, {_count(s['importing_files'], 'file')} would load the changed code on import, directly or indirectly. "
            "Reflection, dependency injection by name and calls from outside the repository are not visible to static analysis."
        )
    if ledger.rejected:
        notes.append(
            f"{ledger.rejected} citation(s) failed verification and the statements relying on them were dropped."
        )
    return {
        "question": ev.question.text,
        "topic": ev.question.topic,
        "intents": ev.question.intents,
        "engine": engine_name,
        "sections": [s.to_dict() for s in sections],
        "primary": [
            {"path": f["path"], "score": f["score"], "symbols": [brief(s) for s in f["symbols"]]} for f in ev.primary
        ],
        "impact": {k: ev.impact[k] for k in ("summary", "files", "tests", "targets")} if ev.impact else None,
        "citations_checked": ledger.checked,
        "citations_rejected": ledger.rejected,
        "notes": notes,
    }


def _count(n: int, noun: str) -> str:
    return f"{n} {noun}{'' if n == 1 else 's'}"


def answer(repo: Repository, engine: SearchEngine, key: str, text: str, writer=None) -> dict:
    """``writer`` is an optional llm.ClaudeWriter; any failure falls back to local."""
    started = time.perf_counter()
    ev = gather(repo, engine, key, text)
    result = None
    if writer is not None and ev.primary:
        ledger = Ledger(repo)
        sections, problem = writer.write(repo, ev, ledger)
        if sections:
            result = _package(ev, sections, ledger, "claude")
            result["model"] = writer.model
        else:
            result = local_answer(repo, ev)
            result["notes"].append(f"Claude could not be used ({problem}); this is the local answer.")
    if result is None:
        result = local_answer(repo, ev)
    result["took_ms"] = round((time.perf_counter() - started) * 1000)
    return result


def to_markdown(result: dict) -> str:
    out = []
    for s in result["sections"]:
        out.append(f"## {s['title']}\n")
        for st in s["statements"]:
            cites = ", ".join(f"{c['path']}:{c['line']}" for c in st["citations"])
            level = f" ({st['confidence']})" if st["confidence"] else ""
            out.append(f"- {st['text']}{level} [{cites}]")
        out.append("")
    out += [f"Note: {n}" for n in result["notes"]]
    return "\n".join(out).strip() + "\n"
