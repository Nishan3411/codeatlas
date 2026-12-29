"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { Ast } from "@/components/Ast";
import { Code } from "@/components/Code";
import { Neighbourhood } from "@/components/Neighbourhood";
import type { ViewProps } from "@/components/Shell";
import { Empty, Grow, Kind, Load, plural, Segmented } from "@/components/ui";
import { query, useApi } from "@/lib/api";
import { FileLink, To, useNav } from "@/lib/nav";
import type { FileInfo, FilePage, Flag } from "@/lib/types";

export function FilesView({ base }: ViewProps) {
  const nav = useNav();
  const path = nav.get("path");
  const files = useApi<FileInfo[]>(`${base}/files`);
  return (
    <div className="files">
      <aside aria-label="Files">
        <Load from={files}>{(list) => <Tree files={list} selected={path} initial={nav.get("filter") ?? ""} key={nav.get("filter")} />}</Load>
      </aside>
      <div className="file-pane">
        {path ? (
          <File key={path} base={base} path={path} />
        ) : nav.get("flagged") ? (
          <Flags base={base} />
        ) : (
          <Empty title="Pick a file">
            <p>Read its source, open its syntax tree, or see which files refer to it.</p>
          </Empty>
        )}
      </div>
    </div>
  );
}

interface Folder {
  name: string;
  path: string;
  folders: Map<string, Folder>;
  files: FileInfo[];
  count: number;
}

function build(files: FileInfo[]): Folder {
  const root: Folder = { name: "", path: "", folders: new Map(), files: [], count: 0 };
  for (const file of files) {
    let at = root;
    at.count++;
    for (const part of file.path.split("/").slice(0, -1)) {
      let next = at.folders.get(part);
      if (!next) at.folders.set(part, (next = { name: part, path: at.path ? `${at.path}/${part}` : part, folders: new Map(), files: [], count: 0 }));
      at = next;
      at.count++;
    }
    at.files.push(file);
  }
  return root;
}

function Tree({ files, selected, initial }: { files: FileInfo[]; selected: string | null; initial: string }) {
  const [filter, setFilter] = useState(initial);
  const needle = useDeferredValue(filter.trim().toLowerCase());
  const matches = useMemo(() => (needle ? files.filter((f) => f.path.toLowerCase().includes(needle)) : null), [files, needle]);
  const root = useMemo(() => build(files), [files]);
  return (
    <>
      <label htmlFor="filter">Filter {plural(files.length, "file")}</label>
      <input id="filter" type="search" value={filter} onChange={(e) => setFilter(e.target.value)} spellCheck={false} />
      {matches ? (
        <ul className="tree flat">
          {matches.length === 0 && <li className="hint">No path contains that.</li>}
          <Grow items={matches} first={100} render={(f) => <Leaf key={f.path} file={f} label={f.path} selected={selected} />} />
        </ul>
      ) : (
        <ul className="tree">
          <Entries folder={root} selected={selected} />
        </ul>
      )}
    </>
  );
}

function Entries({ folder, selected }: { folder: Folder; selected: string | null }) {
  return (
    <>
      {[...folder.folders.values()].map((f) => (
        <Branch key={f.path} folder={f} selected={selected} />
      ))}
      {folder.files.map((f) => (
        <Leaf key={f.path} file={f} label={f.path.split("/").pop()!} selected={selected} />
      ))}
    </>
  );
}

function Branch({ folder, selected }: { folder: Folder; selected: string | null }) {
  const holds = selected?.startsWith(`${folder.path}/`) ?? false;
  const [open, setOpen] = useState(holds);
  return (
    <li>
      <button type="button" className="folder" aria-expanded={open} onClick={() => setOpen(!open)}>
        {folder.name} <span className="count">{folder.count}</span>
      </button>
      {open && (
        <ul>
          <Entries folder={folder} selected={selected} />
        </ul>
      )}
    </li>
  );
}

function Leaf({ file, label, selected }: { file: FileInfo; label: string; selected: string | null }) {
  return (
    <li>
      <To place={{ view: "files", path: file.path }} aria-current={file.path === selected ? "page" : undefined} className={file.is_test ? "leaf test" : "leaf"} scroll={false}>
        {label}
        {file.flags > 0 && <span className="warn"> flagged</span>}
      </To>
    </li>
  );
}

type Tab = "source" | "tree" | "graph";

function File({ base, path }: { base: string; path: string }) {
  const nav = useNav();
  const page = useApi<FilePage>(`${base}/file${query({ path })}`);
  const tab = (nav.get("tab") ?? "source") as Tab;
  const line = Number(nav.get("line")) || undefined;
  const [picked, setPicked] = useState<[number, number] | null>(null);
  return (
    <Load from={page}>
      {(file) => {
        const flags = new Map(file.flags.map((f) => [f.line, `${f.kind}: ${f.excerpt}`]));
        const source = (
          <Code
            source={file.content}
            lang={file.lang}
            path={path}
            scroll
            mark={tab === "tree" ? picked?.[0] : line}
            end={tab === "tree" ? picked?.[1] : undefined}
            flags={flags}
          />
        );
        return (
          <article>
            <header className="file-head">
              <h1 className="mono">{path}</h1>
              <p className="hint">
                {file.lang}, {plural(file.lines, "line")}
                {file.parse_errors > 0 && `, ${plural(file.parse_errors, "syntax error")} as read by the parser`}
              </p>
              <div className="actions">
                <Segmented<Tab>
                  label="Show"
                  value={tab}
                  onChange={(t) => nav.replace({ view: "files", path, tab: t, line })}
                  options={[
                    { value: "source", label: "Source" },
                    { value: "tree", label: "Syntax tree" },
                    { value: "graph", label: "Neighbours" },
                  ]}
                />
                <To place={{ view: "impact", path }} className="button">
                  Impact of this file
                </To>
                <To place={{ view: "docs", path }} className="button">
                  Documentation
                </To>
              </div>
            </header>
            {file.flags.length > 0 && (
              <div className="notice">
                <p>
                  {plural(file.flags.length, "line")} in this file {file.flags.length === 1 ? "looks" : "look"} written to steer an AI tool or to hide text. CodeAtlas treats
                  them as plain text.
                </p>
              </div>
            )}
            {tab === "source" && (
              <div className="with-outline">
                {source}
                <Outline file={file} />
              </div>
            )}
            {tab === "tree" && (
              <div className="with-ast">
                <Ast base={base} path={path} onPick={(a, b) => setPicked([a, b])} />
                {source}
              </div>
            )}
            {tab === "graph" && <Neighbourhood path={`${base}/graph/file${query({ path })}`} label={`Files that refer to ${path}, and files it refers to`} />}
          </article>
        );
      }}
    </Load>
  );
}

function Outline({ file }: { file: FilePage }) {
  const items = file.symbols.filter((s) => s.kind !== "module" && s.kind !== "variable");
  if (!items.length) return null;
  return (
    <nav aria-label="Outline" className="outline">
      <h2>Outline</h2>
      <ul>
        {items.map((s) => (
          <li key={s.id} style={{ paddingLeft: `${(s.qualname.split(".").length - 1) * 12}px` }}>
            <Kind kind={s.kind} />{" "}
            <To place={{ view: "symbol", path: s.path, line: s.name_line }} className="code-link">
              {s.name}
            </To>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Flags({ base }: { base: string }) {
  const flags = useApi<Flag[]>(`${base}/flags`);
  return (
    <Load from={flags}>
      {(list) => (
        <section>
          <h1>Suspicious lines</h1>
          <p>
            Text that looks written to steer an AI tool, and invisible or direction-changing characters. This is a pattern match, so ordinary prose about AI can
            appear here too.
          </p>
          <ul className="refs">
            {list.map((f, i) => (
              <li key={i}>
                <FileLink path={f.path} line={f.line} />
                <span className="relation">{f.kind}</span>
                <code>{f.excerpt}</code>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Load>
  );
}
