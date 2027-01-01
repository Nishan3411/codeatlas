import type { Confidence, FileLinks, SymbolRef } from "./types";

const RANK = { exact: 2, import: 1, name: 0 };

export interface Mark {
  line: number;
  /** Columns count from 0; the end is not included. */
  from: number;
  to: number;
  level: Confidence;
  kind: string;
  target: SymbolRef;
  candidates: number;
}

/**
 * The index knows on which line a reference is, not in which column. Find the name on that line: a call by the name
 * followed by a bracket first, then any whole word. A name that is not there (an alias, say) gets no mark.
 */
export function placeMarks(source: string, data: FileLinks): Mark[] {
  const lines = source.split("\n");
  const targets = new Map(data.targets.map((t) => [t.id, t]));
  const taken = new Set<string>();
  const marks: Mark[] = [];
  const surest = [...data.links].sort((a, b) => RANK[b[2]] - RANK[a[2]]);
  for (const [line, id, level, kind, candidates] of surest) {
    const target = targets.get(id);
    const text = lines[line - 1];
    if (!target || text === undefined) continue;
    const name = target.kind === "module" ? target.path.split("/").pop()!.replace(/\.\w+$/, "") : target.name;
    if (!/^[\w$]+$/.test(name)) continue;
    const word = `(?<![\\w$])${name.replaceAll("$", "\\$")}(?![\\w$])`;
    const hits = [...text.matchAll(new RegExp(word, "g"))].map((m) => m.index);
    if (!hits.length) continue;
    const call = kind === "calls" || kind === "instantiates" ? hits.filter((at) => /^\s*[(<]/.test(text.slice(at + name.length))) : [];
    for (const from of call.length ? call : hits) {
      const key = `${line}:${from}`;
      if (taken.has(key)) continue; // by a reference that is at least as certain
      taken.add(key);
      marks.push({ line, from, to: from + name.length, level, kind, target, candidates });
    }
  }
  return marks.sort((a, b) => a.line - b.line || a.from - b.from);
}
