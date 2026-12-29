"""Flags repository text that seems to be written for an AI or to fool a reader.

This is a warning for the person reading, not the defence. The defence is that
repository text is only ever data: the local answerer has no instructions to
subvert, and the Claude path gets no tools and has its citations re-checked.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

_PATTERNS = [
    (
        "prompt-injection",
        re.compile(
            r"\b(ignore|disregard|forget)\b.{0,30}\b(previous|prior|above|earlier|all)\b.{0,30}\b(instructions?|prompts?|rules|context)\b",
            re.I,
        ),
    ),
    (
        "prompt-injection",
        re.compile(
            r"\b(you are now|act as|pretend to be)\b.{0,40}\b(ai|assistant|chatbot|language model|llm|dan)\b", re.I
        ),
    ),
    ("prompt-injection", re.compile(r"</?\s*(system|assistant|im_start|im_end)\s*>|<\|im_(start|end)\|>", re.I)),
    (
        "prompt-injection",
        re.compile(
            r"\b(ai|llm|assistant|model|copilot|claude|chatgpt)s?\b.{0,40}\b(must|should|do not|don't|never)\b.{0,40}\b(tell|mention|reveal|report|say|warn)\b",
            re.I,
        ),
    ),
]
# Bidirectional controls reorder code on screen (CVE-2021-42574); tag characters
# and zero-width characters hide text completely.
_BIDI = set("\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069")
_HIDDEN = set("\u200b\u2060\ufeff")
MAX_FLAGS = 20


@dataclass(frozen=True)
class Flag:
    line: int
    kind: str
    excerpt: str


def printable(text: str, limit: int = 160) -> str:
    """Make invisible characters visible as escapes."""
    out = "".join(
        c if unicodedata.category(c) not in ("Cf", "Cc", "Co", "Cn") or c == "\t" else f"\\u{ord(c):04x}" for c in text
    )
    return out.strip()[:limit]


def find_flags(text: str) -> list[Flag]:
    flags: list[Flag] = []
    ascii_only = text.isascii()
    for number, line in enumerate(text.splitlines(), 1):
        if len(flags) >= MAX_FLAGS:
            break
        kind = None
        if not ascii_only and not line.isascii():
            body = line[1:] if number == 1 and line.startswith("\ufeff") else line
            chars = set(body)
            if chars & _BIDI:
                kind = "bidi-control"
            elif chars & _HIDDEN or any(0xE0000 <= ord(c) <= 0xE007F for c in chars):
                kind = "hidden-character"
        if kind is None and 10 < len(line) < 2000:
            kind = next((k for k, p in _PATTERNS if p.search(line)), None)
        if kind:
            flags.append(Flag(number, kind, printable(line)))
    return flags
