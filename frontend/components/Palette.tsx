"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { api, query } from "@/lib/api";
import { useNav, type Place } from "@/lib/nav";
import { MAIN_PAGES, REPO_PAGES } from "@/lib/pages";
import type { FileInfo, Repo, SymbolRef } from "@/lib/types";
import { Icon } from "./icons";
import { Dialog } from "./ui";

interface Hit {
  group: string;
  name: string;
  note: string;
  icon: string;
  run: () => void;
}

/** Pages, repositories, files, definitions and commands in one field. A question can be asked straight away. */
export function Palette({ repo, repos, commands, onClose }: { repo: Repo | null; repos: Repo[]; commands: [string, string, () => void][]; onClose: () => void }) {
  const nav = useNav();
  const [text, setText] = useState("");
  const [at, setAt] = useState(0);
  const [files, setFiles] = useState<FileInfo[]>([]);
  const [names, setNames] = useState<SymbolRef[]>([]);
  const list = useRef<HTMLUListElement>(null);
  const base = repo?.indexed_at ? `/api/repos/${repo.id}` : null;

  useEffect(() => {
    if (base) api<FileInfo[]>(`${base}/files`).then(setFiles, () => {});
  }, [base]);
  const typed = text.trim();
  useEffect(() => {
    setNames([]);
    if (!base || typed.length < 2 || /\s/.test(typed)) return;
    const abort = new AbortController();
    const wait = setTimeout(() => api<SymbolRef[]>(`${base}/suggest${query({ q: typed })}`, { signal: abort.signal }).then(setNames, () => {}), 90);
    return () => {
      clearTimeout(wait);
      abort.abort();
    };
  }, [base, typed]);

  const hits = useMemo(() => {
    const words = typed.toLowerCase().split(/\s+/);
    const has = (s: string) => words.every((w) => s.toLowerCase().includes(w));
    const go = (place: Place) => () => nav.go(place);
    const out: Hit[] = [];
    if (base && typed.length > 8 && typed.includes(" ")) {
      out.push({ group: "Question", name: typed, note: "Ask about the code", icon: "ask", run: go({ view: "ask", q: typed }) });
      out.push({ group: "Question", name: typed, note: "Search by meaning", icon: "search", run: go({ view: "search", q: typed }) });
    }
    if (typed) {
      const near = files
        .filter((f) => has(f.path))
        .sort((a, b) => Number(!has(a.path.split("/").pop()!)) - Number(!has(b.path.split("/").pop()!)) || a.is_test - b.is_test || a.path.length - b.path.length);
      for (const s of names.slice(0, 7)) out.push({ group: "Definitions", name: s.qualname, note: `${s.path}:${s.name_line}`, icon: "function", run: go({ view: "files", path: s.path, line: s.name_line }) });
      for (const f of near.slice(0, 7)) out.push({ group: "Files", name: f.path.split("/").pop()!, note: f.path, icon: "file", run: go({ view: "files", path: f.path }) });
    }
    for (const p of [...(base ? REPO_PAGES : []), ...MAIN_PAGES]) if (has(`${p.name} ${p.about}`)) out.push({ group: "Pages", name: p.name, note: p.about, icon: p.icon, run: go({ view: p.view }) });
    for (const r of repos) if (r.id !== repo?.id && r.indexed_at && has(r.name)) out.push({ group: "Repositories", name: r.name, note: "Switch to it", icon: "shelf", run: () => nav.go({ repo: r.id, view: "overview" }) });
    for (const [name, note, run] of commands) if (has(name)) out.push({ group: "Commands", name, note, icon: "right", run });
    return out;
  }, [base, commands, files, names, nav, repo, repos, typed]);

  const on = Math.min(at, hits.length - 1);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [on]);
  const pick = (hit?: Hit) => {
    if (!hit) return;
    onClose();
    // After the dialog has given the focus back, so that a command can move it.
    setTimeout(hit.run);
  };
  return (
    <Dialog title="Go to" onClose={onClose} className="palette">
      <div className="palette-field">
        <Icon name="search" />
        <input
          role="combobox"
          aria-label="Page, file, definition or question"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={hits.length ? `hit-${on}` : undefined}
          autoComplete="off"
          spellCheck={false}
          autoFocus
          placeholder={base ? "File, function, page or a whole question" : "Page or repository"}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setAt(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") setAt((on + 1) % hits.length);
            else if (e.key === "ArrowUp") setAt((on - 1 + hits.length) % hits.length);
            else if (e.key === "Enter") pick(hits[on]);
            else return;
            e.preventDefault();
          }}
        />
      </div>
      <ul role="listbox" id="palette-list" aria-label="Results" ref={list}>
        {hits.map((hit, i) => (
          <li key={`${hit.group}-${hit.name}-${hit.note}`} role="option" id={`hit-${i}`} aria-selected={i === on} onClick={() => pick(hit)} onPointerMove={() => setAt(i)}>
            <Icon name={hit.icon} size={18} />
            <b>{hit.name}</b>
            <span>{hit.note}</span>
            {hit.group !== hits[i - 1]?.group && <i>{hit.group}</i>}
          </li>
        ))}
      </ul>
      {hits.length === 0 && <p className="hint">Nothing has that name.</p>}
    </Dialog>
  );
}
