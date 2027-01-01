"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Ast } from "@/components/Ast";
import { Code } from "@/components/Code";
import { Editor } from "@/components/Editor";
import { Icon } from "@/components/icons";
import { Neighbourhood } from "@/components/Neighbourhood";
import { Actions, type ViewProps } from "@/components/Shell";
import { Tree } from "@/components/Tree";
import { Certainty, CertaintyLegend, Empty, Grow, Handle, Head, Kind, LEVELS, Load, Loading, plural, Problem, reflow, Tabs, useSay } from "@/components/ui";
import { Statements } from "@/views/Ask";
import { api, query, useApi, type ApiError } from "@/lib/api";
import { placeMarks, type Mark } from "@/lib/links";
import { FileLink, SymbolLink, To, useNav } from "@/lib/nav";
import { peek, put, setPrefs, tick, useStored } from "@/lib/store";
import type { Answer, Edge, FileInfo, FileLinks, FilePage, Flag, FullSymbol, SymbolPage } from "@/lib/types";

type Dock = "inspect" | "graph" | "ask" | "tree";

/** True on a screen without room, or without a mouse, for an editor made for desks. */
function useNarrow() {
  const [narrow, setNarrow] = useState<boolean | null>(null);
  useEffect(() => {
    const media = matchMedia("(max-width: 800px)");
    const update = () => setNarrow(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return narrow;
}

const parse = (place: string | null) => {
  const [, path, line] = /^(.*?)(?::(\d+))?$/.exec(place ?? "") ?? [];
  return path ? { path, line: Number(line) || undefined } : null;
};

export function FilesView({ base, repo }: ViewProps) {
  const nav = useNav();
  const [prefs] = useStored("prefs");
  const [tabs] = useStored("tabs");
  const say = useSay();
  const narrow = useNarrow();
  const path = nav.get("path");
  const side = parse(nav.get("side"));
  const flagged = nav.get("flagged");
  const files = useApi<FileInfo[]>(`${base}/files`);
  const known = useMemo(() => new Set(files.data?.map((f) => f.path)), [files.data]);
  const open = useMemo(() => {
    const kept = (tabs[repo.id] ?? []).filter((p) => !known.size || known.has(p));
    return path && !kept.includes(path) ? [...kept, path] : kept;
  }, [tabs, repo.id, path, known]);
  useEffect(() => {
    if (!path || !known.has(path)) return;
    const all = peek("tabs");
    if (!all[repo.id]?.includes(path)) put("tabs", { ...all, [repo.id]: [...(all[repo.id] ?? []), path].slice(-12) });
    tick("read");
  }, [path, known, repo.id]);

  const close = useCallback(
    (gone: string) => {
      const all = peek("tabs");
      const old = open;
      const rest = old.filter((p) => p !== gone);
      const setTabs = (list: string[]) => put("tabs", { ...peek("tabs"), [repo.id]: list });
      put("tabs", { ...all, [repo.id]: rest });
      if (gone === path) nav.go({ view: "files", path: rest[Math.max(0, old.indexOf(gone) - 1)] ?? null, side: nav.get("side") });
      say(`${gone.split("/").pop()} is closed.`, {
        name: "Undo",
        run: () => {
          setTabs(old);
          nav.go({ view: "files", path: gone, side: nav.get("side") });
        },
      });
    },
    [nav, open, path, repo.id, say],
  );

  if (narrow === null) return <Loading />;
  if (narrow)
    return (
      <div className="desk-phone">
        {path ? (
          <>
            <To place={{ view: "files" }} className="button">
              <Icon name="tree" size={18} /> All files
            </To>
            <Pane key={path} base={base} path={path} line={Number(nav.get("line")) || undefined} narrow dock />
          </>
        ) : flagged ? (
          <Flags base={base} />
        ) : (
          <>
            <h1>Code</h1>
            <Load from={files}>{(list) => <Tree files={list} selected={null} initial={nav.get("filter") ?? ""} />}</Load>
          </>
        )}
      </div>
    );
  return (
    <div className="desk" data-tree={prefs.treeOpen || undefined} style={{ "--tree": `${prefs.tree}px`, "--dock": `${prefs.dock}px` } as React.CSSProperties}>
      {prefs.treeOpen && (
        <>
          <aside aria-label="Files">
            <Load from={files}>{(list) => <Tree files={list} selected={path} initial={nav.get("filter") ?? ""} key={nav.get("filter")} />}</Load>
          </aside>
          <Handle label="Width of the file list" value={prefs.tree} min={180} max={480} onChange={(tree) => setPrefs({ tree })} />
        </>
      )}
      <div className="desk-main">
        <div className="file-tabs">
          <button type="button" className="icon-button" aria-label={prefs.treeOpen ? "Hide the file list" : "Show the file list"} aria-pressed={prefs.treeOpen} onClick={() => setPrefs({ treeOpen: !prefs.treeOpen })}>
            <Icon name="tree" size={18} />
          </button>
          <ul aria-label="Open files">
            {open.map((p) => (
              <li key={p} data-on={p === path || undefined}>
                <To place={{ view: "files", path: p, side: nav.get("side") }} title={p} aria-current={p === path ? "page" : undefined} scroll={false}>
                  {shortest(p, open)}
                </To>
                <button type="button" className="icon-button" aria-label={`Close ${p}`} onClick={() => close(p)}>
                  <Icon name="close" size={14} />
                </button>
              </li>
            ))}
          </ul>
          {path && (
            <span className="tab-tools">
              <button
                type="button"
                className="icon-button"
                aria-label={side ? "Close the second editor" : "Split the editor"}
                aria-pressed={!!side}
                title={side ? "Close the second editor" : "Split the editor"}
                onClick={() => nav.go(nav.here({ side: side ? null : `${path}${nav.get("line") ? `:${nav.get("line")}` : ""}` }))}
              >
                <Icon name="split" size={18} />
              </button>
              <button type="button" className="icon-button" aria-label={prefs.dockOpen ? "Hide the assistant" : "Show the assistant"} title="The assistant" aria-pressed={prefs.dockOpen} onClick={() => setPrefs({ dockOpen: !prefs.dockOpen })}>
                <Icon name="dock" size={18} />
              </button>
              <Actions path={path} name={path} />
            </span>
          )}
        </div>
        {path ? (
          <Pane key={path} base={base} path={path} line={Number(nav.get("line")) || undefined} dock={prefs.dockOpen} side={side} onClose={() => close(path)} />
        ) : flagged ? (
          <div className="pad">
            <Flags base={base} />
          </div>
        ) : (
          <Start base={base} open={open} />
        )}
      </div>
    </div>
  );
}

/** The name alone, with its folder where two open files share it. */
const shortest = (path: string, open: string[]) => {
  const name = path.split("/").pop()!;
  return open.some((o) => o !== path && o.split("/").pop() === name) ? path.split("/").slice(-2).join("/") : name;
};

function Start({ base, open }: { base: string; open: string[] }) {
  const top = useApi<{ rows: FullSymbol[] }>(`${base}/definitions?limit=8`);
  return (
    <div className="pad desk-start">
      <h1>{open.length ? "Pick a file" : "Open a file"}</h1>
      <p className="lead">Underlined names lead somewhere. The kind of line says how sure that is:</p>
      <CertaintyLegend />
      <Load from={top}>
        {(d) => (
          <section>
            <h2>Used from the most places</h2>
            <ul className="refs">
              {d.rows.map((s) => (
                <li key={s.id}>
                  <Kind kind={s.kind} />
                  <To place={{ view: "files", path: s.path, line: s.name_line }} className="code-link">
                    {s.qualname}
                  </To>
                  <span className="path-link">{s.path}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </Load>
    </div>
  );
}

const innermost = (file: FilePage, line: number) =>
  file.symbols.filter((s) => s.kind !== "module" && s.kind !== "variable" && s.start_line <= line && s.end_line >= line).sort((a, b) => a.end_line - a.start_line - (b.end_line - b.start_line))[0] ?? null;

/** One or two editors, and the assistant that follows the cursor of the first. */
function Pane({ base, path, line, side, dock, narrow, onClose }: { base: string; path: string; line?: number; side?: { path: string; line?: number } | null; dock?: boolean; narrow?: boolean; onClose?: () => void }) {
  const nav = useNav();
  const [prefs] = useStored("prefs");
  const page = useApi<FilePage>(`${base}/file${query({ path })}`);
  const links = useApi<FileLinks>(`${base}/links${query({ path })}`);
  const [cursor, setCursor] = useState<{ line: number; mark: Mark | null }>({ line: line ?? 1, mark: null });
  const [picked, setPicked] = useState<[number, number] | null>(null);
  useEffect(() => {
    if (line) setCursor({ line, mark: null });
    setPicked(null);
  }, [line]);
  const tab = ({ tree: "tree", graph: "graph", ask: "ask" }[nav.get("tab") ?? ""] ?? "inspect") as Dock;
  return (
    <div className="desk-body" data-dock={dock || undefined}>
      <div className="editors" data-two={!!side || undefined}>
        <Source page={page} links={links} line={line} picked={tab === "tree" ? picked : null} narrow={narrow} onCursor={(l, mark) => setCursor({ line: l, mark })} onClose={onClose ?? (() => {})} />
        {side && (
          <section className="side" aria-label={`Second editor: ${side.path}`}>
            <header>
              <FileLink path={side.path} line={side.line} />
              <button type="button" className="icon-button" aria-label="Close the second editor" onClick={() => nav.go(nav.here({ side: null }))}>
                <Icon name="close" size={16} />
              </button>
            </header>
            <Second key={side.path} base={base} path={side.path} line={side.line} />
          </section>
        )}
      </div>
      {dock && (
        <>
          {!narrow && <Handle reverse label="Width of the assistant" value={prefs.dock} min={300} max={640} onChange={(v) => setPrefs({ dock: v })} />}
          <aside className="dock" aria-label="Assistant">
            <Load from={page}>
              {(file) => {
                const symbol = innermost(file, cursor.line);
                return (
                  <Tabs<Dock>
                    label="Assistant"
                    value={tab}
                    onChange={(t) => nav.replace(nav.here({ tab: t === "inspect" ? null : t }))}
                    tabs={[
                      ["inspect", "Inspect"],
                      ["graph", "Links"],
                      ["ask", "Ask"],
                      ["tree", "Syntax"],
                    ]}
                  >
                    {tab === "inspect" && <Inspect base={base} file={file} symbol={symbol} mark={cursor.mark} />}
                    {tab === "graph" && (
                      <Neighbourhood
                        narrow
                        path={symbol ? `${base}/graph/symbol/${symbol.id}` : `${base}/graph/file${query({ path })}`}
                        label={symbol ? `What uses ${symbol.qualname}, and what it uses` : `Files that refer to ${path}, and files it refers to`}
                      />
                    )}
                    {tab === "ask" && <SideAsk key={symbol?.id} base={base} path={path} symbol={symbol} />}
                    {tab === "tree" && <Ast base={base} path={path} onPick={(a, b) => setPicked([a, b])} />}
                  </Tabs>
                );
              }}
            </Load>
          </aside>
        </>
      )}
    </div>
  );
}

type Loaded<T> = ReturnType<typeof useApi<T>>;

function Second({ base, path, line }: { base: string; path: string; line?: number }) {
  const page = useApi<FilePage>(`${base}/file${query({ path })}`);
  const links = useApi<FileLinks>(`${base}/links${query({ path })}`);
  const nav = useNav();
  return <Source page={page} links={links} line={line} second onCursor={() => {}} onClose={() => nav.go(nav.here({ side: null }))} />;
}

function Source({ page, links, line, picked = null, narrow, second, onCursor, onClose }: { page: Loaded<FilePage>; links: Loaded<FileLinks>; line?: number; picked?: [number, number] | null; narrow?: boolean; second?: boolean; onCursor: (line: number, mark: Mark | null) => void; onClose: () => void }) {
  const nav = useNav();
  const [prefs] = useStored("prefs");
  const marks = useMemo(() => (page.data && links.data ? placeMarks(page.data.content, links.data) : []), [page.data, links.data]);
  const used = useMemo(() => new Map(page.data?.symbols.flatMap((s) => (s.kind !== "module" && links.data?.used[s.id] ? [[s.name_line, links.data.used[s.id]!] as const] : [])) ?? []), [page.data, links.data]);
  return (
    <div className="source">
      <Load from={page}>
        {(file) => (
          <>
            {file.flags.length > 0 && (
              <div className="notice">
                <p>
                  {plural(file.flags.length, "line")} here {file.flags.length === 1 ? "looks" : "look"} written to steer an AI tool or to hide text. CodeAtlas treats them as plain text.
                </p>
              </div>
            )}
            {narrow ? (
              <>
                <h1 className="mono file-name">{file.path}</h1>
                <Code source={file.content} lang={file.lang} path={file.path} scroll mark={picked?.[0] ?? line} end={picked?.[1]} marks={marks} flags={new Map(file.flags.map((f) => [f.line, `${f.kind}: ${f.excerpt}`]))} />
              </>
            ) : (
              <>
                <h1 className="sr-only">{file.path}</h1>
                <Editor
                  file={file}
                  marks={marks}
                  used={used}
                  line={line}
                  picked={picked}
                  large={prefs.size === "large"}
                  onCursor={onCursor}
                  onClose={onClose}
                  onUses={(at) => nav.go({ view: "symbol", path: file.path, line: at })}
                  onOpen={({ target }, side) => {
                    if (side && !second) nav.go(nav.here({ side: `${target.path}:${target.name_line}` }));
                    else nav.go({ view: "files", path: target.path, line: target.name_line });
                  }}
                />
              </>
            )}
          </>
        )}
      </Load>
    </div>
  );
}

function Inspect({ base, file, symbol, mark }: { base: string; file: FilePage; symbol: FullSymbol | null; mark: Mark | null }) {
  const nav = useNav();
  const page = useApi<SymbolPage>(symbol ? `${base}/symbols/${symbol.id}` : null);
  return (
    <div className="inspect">
      {mark && (
        <section className="under" aria-label="Under the cursor">
          <p className="hint">Under the cursor</p>
          <p>
            <Kind kind={mark.target.kind} /> <b className="mono">{mark.target.qualname}</b>
          </p>
          <FileLink path={mark.target.path} line={mark.target.name_line} />
          <p>
            <Certainty level={mark.level} /> <span className="hint">{LEVELS[mark.level].help}</span>
          </p>
          <div className="actions">
            <To className="button" place={{ view: "files", path: mark.target.path, line: mark.target.name_line }}>
              Go there
            </To>
            <To className="button" place={nav.here({ side: `${mark.target.path}:${mark.target.name_line}` })}>
              Open beside
            </To>
          </div>
        </section>
      )}
      {symbol ? (
        <>
          <section>
            <p>
              <Kind kind={symbol.kind} />
            </p>
            <h2 className="mono">{symbol.qualname}</h2>
            <pre className="signature" tabIndex={0}>
              {symbol.signature}
            </pre>
            {symbol.doc ? <p className="doc" tabIndex={0}>{reflow(symbol.doc)}</p> : <p className="hint">No comment from its authors.</p>}
            <div className="actions">
              <To className="button" place={{ view: "impact", path: symbol.path, line: symbol.name_line }}>
                What would a change reach?
              </To>
              <To className="button" place={{ view: "symbol", path: symbol.path, line: symbol.name_line }}>
                Full page
              </To>
            </div>
          </section>
          <Load from={page}>
            {(s) => (
              <>
                <Uses title="Used by" edges={s.incoming} side="src" />
                <Uses title="Uses" edges={s.outgoing} side="dst" />
              </>
            )}
          </Load>
        </>
      ) : (
        <>
          <section>
            <h2 className="mono">{file.path.split("/").pop()}</h2>
            <p className="hint">
              {file.lang}, {plural(file.lines, "line")}
              {file.parse_errors > 0 && `, ${plural(file.parse_errors, "syntax error")} as read by the parser`}. Put the cursor into a function to see what uses it.
            </p>
            <div className="actions">
              <To className="button" place={{ view: "impact", path: file.path }}>
                Impact of this file
              </To>
              <To className="button" place={{ view: "docs", path: file.path }}>
                Documentation
              </To>
            </div>
          </section>
          <Outline file={file} />
        </>
      )}
    </div>
  );
}

function Uses({ title, edges, side }: { title: string; edges: Edge[]; side: "src" | "dst" }) {
  return (
    <section>
      <h3>
        {title} <span className="count">{edges.length}</span>
      </h3>
      {edges.length === 0 ? (
        <p className="hint">{side === "src" ? "No reference found in this repository." : "Nothing from this repository."}</p>
      ) : (
        <ul className="refs">
          <Grow
            items={edges}
            first={10}
            render={(e) => (
              <li key={`${e.src.id}-${e.dst.id}-${e.kind}`}>
                <SymbolLink symbol={e[side]} />
                <Certainty level={e.confidence} />
                <FileLink path={e.path} line={e.lines[0]} short />
              </li>
            )}
          />
        </ul>
      )}
    </section>
  );
}

function Outline({ file }: { file: FilePage }) {
  const items = file.symbols.filter((s) => s.kind !== "module" && s.kind !== "variable");
  if (!items.length) return null;
  return (
    <nav aria-label="Outline" className="outline">
      <h3>Outline</h3>
      <ul>
        <Grow
          items={items}
          first={80}
          render={(s) => (
            <li key={s.id} style={{ paddingLeft: `${(s.qualname.split(".").length - 1) * 14}px` }}>
              <Kind kind={s.kind} short />{" "}
              <To place={{ view: "files", path: s.path, line: s.name_line }} className="code-link" scroll={false}>
                {s.name}
              </To>
            </li>
          )}
        />
      </ul>
    </nav>
  );
}

function SideAsk({ base, path, symbol }: { base: string; path: string; symbol: FullSymbol | null }) {
  const name = symbol?.qualname ?? path.split("/").pop()!;
  const [state, setState] = useState<{ q: string; answer?: Answer; error?: ApiError } | null>(null);
  const ask = (q: string) => {
    setState({ q });
    api<Answer>(`${base}/ask`, { method: "POST", body: { question: q } }).then(
      (answer) => (setState({ q, answer }), tick("ask")),
      (error) => setState({ q, error }),
    );
  };
  return (
    <div className="side-ask">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const q = String(new FormData(e.currentTarget).get("q")).trim();
          if (q.length > 2) ask(q);
        }}
      >
        <label htmlFor="side-q">Ask about this code</label>
        <div className="join">
          <input id="side-q" name="q" maxLength={500} autoComplete="off" />
          <button type="submit" className="primary">
            Ask
          </button>
        </div>
      </form>
      {!state && (
        <ul className="suggested">
          {[`What does ${name} do?`, `What is affected if I change ${name}?`, `Where is ${name} used?`].map((q) => (
            <li key={q}>
              <button type="button" className="quiet" onClick={() => ask(q)}>
                {q}
              </button>
            </li>
          ))}
        </ul>
      )}
      {state && <h2>{state.q}</h2>}
      {state && !state.answer && !state.error && <Loading label="Reading the index" />}
      {state?.error && <Problem error={state.error} retry={() => ask(state.q)} />}
      {state?.answer && (
        <>
          <Statements answer={state.answer} />
          <To className="button" place={{ view: "ask", q: state.q }}>
            Full answer
          </To>
        </>
      )}
    </div>
  );
}

function Flags({ base }: { base: string }) {
  const flags = useApi<Flag[]>(`${base}/flags`);
  return (
    <Load from={flags}>
      {(list) => (
        <section>
          <Head title="Suspicious lines">
            Text that looks written to steer an AI tool, and invisible or direction-changing characters. This is a pattern match, so ordinary prose about AI can appear here too.
          </Head>
          {list.length === 0 && <Empty title="None in this repository" />}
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
