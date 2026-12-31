"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, setToken, useApi } from "@/lib/api";
import { To, useNav } from "@/lib/nav";
import { MAIN_PAGES, MAIN_VIEWS, REPO_PAGES, type PageInfo } from "@/lib/pages";
import { setPrefs, useStored } from "@/lib/store";
import type { Config, Repo } from "@/lib/types";
import { AskView } from "@/views/Ask";
import { DepsView } from "@/views/Deps";
import { DocsView } from "@/views/Docs";
import { FilesView } from "@/views/Files";
import { FunctionsView } from "@/views/Functions";
import { HistoryView } from "@/views/History";
import { HomeView } from "@/views/Home";
import { ImpactView } from "@/views/Impact";
import { ImportView } from "@/views/Import";
import { IntegrationsView } from "@/views/Integrations";
import { MapView } from "@/views/Map";
import { OverviewView } from "@/views/Overview";
import { SearchView } from "@/views/Search";
import { SettingsView } from "@/views/Settings";
import { SymbolView } from "@/views/Symbol";
import { Icon, Mark } from "./icons";
import { Palette } from "./Palette";
import { day, Dialog, Empty, Loading, MenuButton, moment, plural, Problem, SayContext, type Say } from "./ui";

export interface ViewProps {
  repo: Repo;
  config: Config;
  base: string;
}
export interface MainProps {
  config: Config;
  repos: Repo[];
  reload: () => void;
}
const VIEWS: Record<string, (props: ViewProps) => ReactNode> = {
  overview: OverviewView,
  files: FilesView,
  map: MapView,
  search: SearchView,
  ask: AskView,
  deps: DepsView,
  functions: FunctionsView,
  symbol: SymbolView,
  impact: ImpactView,
  docs: DocsView,
  history: HistoryView,
};
const MAIN: Record<string, (props: MainProps) => ReactNode> = { home: HomeView, import: ImportView, integrations: IntegrationsView, settings: SettingsView };
const NAMES: Record<string, string> = { ...Object.fromEntries([...REPO_PAGES, ...MAIN_PAGES].map((p) => [p.view, p.name])), symbol: "Function" };

export const SHORTCUTS: [string, string][] = [
  ["⌘ K or Ctrl K", "Find a page, file, definition or command"],
  ["G, then a letter", "Go to a page. The letters are in the tooltips of the navigation"],
  ["B", "Show or hide the names in the navigation"],
  ["/", "Search the code"],
  ["?", "This list"],
  ["⌘ or Ctrl + click", "In the editor: open a definition beside the file"],
  ["F12, Shift F12", "In the editor: go to the definition, see what uses it"],
  ["Alt W", "In the editor: close the file"],
];

const typing = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement;
  return t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || !!t.closest?.(".monaco-editor");
};
const running = (r: Repo) => r.job?.status === "queued" || r.job?.status === "running";

export function Shell() {
  const nav = useNav();
  const [prefs] = useStored("prefs");
  const config = useApi<Config>("/api/config");
  const repos = useApi<Repo[]>(config.data ? "/api/repos" : null);
  const all = useKept(repos.data);
  const repo = all?.find((r) => r.id === nav.repo) ?? null;
  const [open, setOpen] = useState<"palette" | "keys" | null>(null);
  const [drawer, setDrawer] = useState(false);
  const { say, toasts, drop } = useToasts();
  const busy = all?.some(running) ?? false;
  const reload = repos.reload;

  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(reload, 1000);
    return () => clearInterval(timer);
  }, [busy, reload]);

  // Say when an index is ready, wherever the reader is by then.
  const before = useRef<Repo[]>([]);
  const go = useRef(nav.go);
  go.current = nav.go;
  useEffect(() => {
    if (!all) return;
    for (const r of all) {
      const old = before.current.find((o) => o.id === r.id);
      if (!old || !running(old) || running(r)) continue;
      if (r.job?.status === "done") say(`${r.name} is indexed.`, { name: "Open", run: () => go.current({ repo: r.id, view: "overview" }) });
      else say(`${r.name} could not be indexed: ${r.job?.error ?? "unknown error"}`);
    }
    before.current = all;
  }, [all, say]);

  useEffect(() => {
    document.title = [NAMES[nav.view], nav.get("path")?.split("/").pop(), !MAIN_VIEWS.has(nav.view) && repo?.name, "CodeAtlas"].filter(Boolean).join(" · ");
    setDrawer(false);
  }, [nav, repo?.name]);
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = prefs.theme;
    if (prefs.size === "large") root.dataset.size = "large";
    else delete root.dataset.size;
  }, [prefs.theme, prefs.size]);

  const flip = useCallback(() => {
    const light = prefs.theme === "light" || (prefs.theme === "system" && matchMedia("(prefers-color-scheme: light)").matches);
    setPrefs({ theme: light ? "dark" : "light" });
  }, [prefs.theme]);
  const again = useCallback(
    (r: Repo) =>
      api(`/api/repos/${r.id}/reindex`, { method: "POST" }).then(
        () => (say(`Reading ${r.name} again.`), reload()),
        (e) => say(e.message),
      ),
    [reload, say],
  );

  const chord = useRef(0);
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen("palette");
        return;
      }
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey || document.querySelector("dialog[open]")) return;
      const key = e.key.toLowerCase();
      if (Date.now() - chord.current < 1200) {
        chord.current = 0;
        const page = [...(repo?.indexed_at ? REPO_PAGES : []), ...MAIN_PAGES].find((p) => p.key === key);
        if (page) {
          e.preventDefault();
          nav.go({ view: page.view });
        }
        return;
      }
      if (key === "g") chord.current = Date.now();
      else if (key === "b") setPrefs({ rail: !prefs.rail });
      else if (e.key === "?") setOpen("keys");
      else if (key === "/" && repo?.indexed_at) {
        e.preventDefault();
        nav.go({ view: "search" });
      }
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, [nav, prefs.rail, repo?.indexed_at]);

  const commands = useMemo<[string, string, () => void][]>(
    () => [
      ["Switch between dark and light", "Appearance", flip],
      ["Show or hide the navigation", "Layout", () => setPrefs({ rail: !prefs.rail })],
      ["Show or hide the assistant", "Layout of the editor", () => setPrefs({ dockOpen: !prefs.dockOpen })],
      ["Keyboard shortcuts", "Help", () => setOpen("keys")],
      ...(repo ? ([[`Read ${repo.name} again`, "Indexes what changed", () => again(repo)]] as [string, string, () => void][]) : []),
    ],
    [again, flip, prefs.dockOpen, prefs.rail, repo],
  );

  if (config.error?.status === 401) return <TokenGate onReady={config.reload} />;

  let main: ReactNode;
  let wide = false;
  if (config.error || (repos.error && !all)) main = <Problem error={(config.error ?? repos.error)!} retry={config.error ? config.reload : repos.reload} />;
  else if (!config.data || !all) main = <Loading />;
  else if (MAIN[nav.view]) {
    const View = MAIN[nav.view]!;
    main = <View config={config.data} repos={all} reload={repos.reload} />;
  } else if (!repo)
    main = (
      <Empty title="This repository is not here">
        <p>It may have been removed.</p>
        <To place={{ repo: "" }} className="button">
          All repositories
        </To>
      </Empty>
    );
  else if (!repo.indexed_at)
    main = (
      <Empty title={repo.job?.status === "failed" ? "Indexing failed" : "Still reading the code"}>
        <p>{repo.job?.error || repo.job?.phase || "Waiting for the indexer."}</p>
        {repo.job?.status === "failed" && (
          <button type="button" onClick={() => again(repo)}>
            Try again
          </button>
        )}
        <To place={{ repo: "" }} className="button">
          All repositories
        </To>
      </Empty>
    );
  else {
    // A finished re-index changes symbol ids, so views start afresh.
    const key = `${repo.id}-${repo.indexed_at}`;
    const View = VIEWS[nav.view];
    wide = nav.view === "files";
    main = View ? <View key={key} repo={repo} config={config.data} base={`/api/repos/${repo.id}`} /> : <Empty title="There is no such page" />;
  }

  return (
    <SayContext.Provider value={say}>
      <div className="app" data-rail={prefs.rail ? "open" : "closed"} data-drawer={drawer || undefined}>
        <a className="skip" href="#main">
          Skip to content
        </a>
        <header className="top">
          <button type="button" className="icon-button burger" aria-label="Navigation" aria-expanded={drawer} onClick={() => setDrawer(!drawer)}>
            <Icon name={drawer ? "close" : "menu"} />
          </button>
          <To place={{ repo: "" }} className="brand" aria-label="CodeAtlas, all repositories">
            <Mark />
            <span>CodeAtlas</span>
          </To>
          {all && <Where repo={repo} repos={all} />}
          <button type="button" className="find" aria-label="Search files, definitions and pages" onClick={() => setOpen("palette")}>
            <Icon name="search" size={18} />
            <span>Go to file, function or page</span>
            <kbd>⌘K</kbd>
          </button>
          <button type="button" className="icon-button" onClick={flip} aria-label="Switch between dark and light">
            <Icon name={prefs.theme === "light" ? "moon" : "sun"} />
          </button>
        </header>
        <Rail repo={repo} open={prefs.rail} />
        {drawer && <button type="button" className="scrim" aria-label="Close the navigation" onClick={() => setDrawer(false)} />}
        <main id="main" tabIndex={-1} data-wide={wide || undefined}>
          {main}
        </main>
        <Status repo={repo} config={config.data} again={again} />
      </div>
      <div className="toasts" role="status">
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            <p>{t.text}</p>
            {t.action && (
              <button
                type="button"
                className="quiet"
                onClick={() => {
                  t.action!.run();
                  drop(t.id);
                }}
              >
                {t.action.name}
              </button>
            )}
            <button type="button" className="icon-button" aria-label="Dismiss" onClick={() => drop(t.id)}>
              <Icon name="close" size={16} />
            </button>
          </div>
        ))}
      </div>
      {open === "palette" && <Palette repo={repo} repos={all ?? []} commands={commands} onClose={() => setOpen(null)} />}
      {open === "keys" && (
        <Dialog title="Keyboard shortcuts" onClose={() => setOpen(null)}>
          <dl className="keys">
            {SHORTCUTS.map(([keys, what]) => (
              <div key={keys}>
                <dt>
                  <kbd>{keys}</kbd>
                </dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        </Dialog>
      )}
    </SayContext.Provider>
  );
}

/** While a list is being refreshed, the last one stays on the screen. */
function useKept<T>(value: T | null): T | null {
  const kept = useRef<T | null>(null);
  if (value !== null) kept.current = value;
  return value ?? kept.current;
}

function useToasts() {
  const [toasts, setToasts] = useState<{ id: number; text: string; action?: { name: string; run: () => void } }[]>([]);
  const drop = useCallback((id: number) => setToasts((all) => all.filter((t) => t.id !== id)), []);
  const say = useCallback<Say>(
    (text, action) => {
      const id = Date.now() + Math.random();
      setToasts((all) => [...all.slice(-2), { id, text, action }]);
      setTimeout(() => drop(id), action ? 9000 : 5000);
    },
    [drop],
  );
  return { say, toasts, drop };
}

function Where({ repo, repos }: { repo: Repo | null; repos: Repo[] }) {
  const nav = useNav();
  const path = nav.get("path") ?? (nav.view === "map" ? nav.get("prefix") : null);
  const main = MAIN_VIEWS.has(nav.view);
  return (
    <nav className="where" aria-label="Breadcrumb">
      {repo && (
        <select aria-label="Repository" value={repo.id} onChange={(e) => nav.go({ repo: e.target.value, view: main || path ? "overview" : nav.view })}>
          {repos.map((r) => (
            <option key={r.id} value={r.id} disabled={!r.indexed_at}>
              {r.name}
            </option>
          ))}
        </select>
      )}
      <ol>
        <li>
          {path && !main ? <To place={{ view: nav.view === "symbol" ? "functions" : nav.view }}>{nav.view === "symbol" ? "Functions" : NAMES[nav.view]}</To> : <span aria-current="page">{NAMES[nav.view]}</span>}
        </li>
        {path &&
          !main &&
          path.split("/").map((part, i, all) => {
            const at = all.slice(0, i + 1).join("/");
            const last = i === all.length - 1;
            return (
              <li key={at}>
                {last ? (
                  <span aria-current="page">{part}</span>
                ) : (
                  <To place={{ view: "map", prefix: at }} title={`${at} in the architecture`}>
                    {part}
                  </To>
                )}
              </li>
            );
          })}
      </ol>
    </nav>
  );
}

function Rail({ repo, open }: { repo: Repo | null; open: boolean }) {
  const nav = useNav();
  const item = (p: PageInfo) => {
    const on = nav.view === p.view || (p.view === "functions" && nav.view === "symbol");
    return (
      <li key={p.view}>
        <To place={MAIN_VIEWS.has(p.view) ? { view: p.view } : { view: p.view, repo: repo?.id }} aria-current={on ? "page" : undefined} title={`${p.name}${p.key ? ` (G ${p.key.toUpperCase()})` : ""}`}>
          <Icon name={p.icon} />
          <span>{p.name}</span>
        </To>
      </li>
    );
  };
  return (
    <nav className="rail" aria-label="Pages">
      {repo?.indexed_at ? <ul>{REPO_PAGES.map(item)}</ul> : null}
      <ul className="rail-main">{MAIN_PAGES.map(item)}</ul>
      <button type="button" className="fold" aria-expanded={open} onClick={() => setPrefs({ rail: !open })}>
        <Icon name="tree" />
        <span>{open ? "Hide names" : "Show names"}</span>
      </button>
    </nav>
  );
}

/** The last line of the window: what exactly is being looked at. */
function Status({ repo, config, again }: { repo: Repo | null; config: Config | null; again: (r: Repo) => void }) {
  const stats = repo?.stats;
  const busy = repo ? running(repo) : false;
  return (
    <footer className="status">
      {repo && stats ? (
        <>
          <span className="mono" title="The commit that was read">
            {repo.commit_sha?.slice(0, 10) ?? "local folder"}
          </span>
          <span>{plural(stats.files, "file")}</span>
          <span className="wide">{plural(stats.lines, "line")}</span>
          <span className="wide">{plural(stats.symbols, "definition")}</span>
          <span className="wide" title={moment(repo.indexed_at!)}>
            read {day(repo.indexed_at!)}
          </span>
          {stats.flags > 0 && (
            <To place={{ view: "files", flagged: 1 }} className="warn">
              {plural(stats.flags, "suspicious line")}
            </To>
          )}
          <button type="button" className="quiet" disabled={busy} onClick={() => again(repo)}>
            <Icon name="refresh" size={14} /> {busy ? repo.job?.phase || "Waiting" : "Read again"}
          </button>
        </>
      ) : (
        <span>No repository is open</span>
      )}
      {config && (
        <span className="end wide" title={config.llm.enabled ? "Excerpts of the code are sent to Anthropic when you ask a question" : "No language model is used, and nothing leaves this computer"}>
          {config.llm.enabled ? `Answers by ${config.llm.model}` : "Answers are composed locally"}
        </span>
      )}
    </footer>
  );
}

function TokenGate({ onReady }: { onReady: () => void }) {
  const [wrong, setWrong] = useState(false);
  return (
    <main className="gate">
      <h1>
        <Mark size={34} /> CodeAtlas
      </h1>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          setToken(String(new FormData(event.currentTarget).get("token")).trim());
          await api("/api/config").then(onReady, () => setWrong(true));
        }}
      >
        <label htmlFor="token">Access token</label>
        <input id="token" name="token" type="password" autoComplete="current-password" required aria-invalid={wrong} aria-describedby="token-help" />
        <p id="token-help" className={wrong ? "field-error" : "hint"} role={wrong ? "alert" : undefined}>
          {wrong ? "That token was not accepted." : "The value of CODEATLAS_ACCESS_TOKEN on the server. It is kept until this tab closes."}
        </p>
        <button type="submit" className="primary">
          Open
        </button>
      </form>
    </main>
  );
}

/** What can be done with a definition or a file, the same everywhere. */
export function useActions() {
  const nav = useNav();
  return useCallback(
    (path: string, line?: number): [string, () => void][] => [
      ["Open", () => nav.go({ view: "files", path, line })],
      ["Open to the side", () => nav.go({ ...(nav.view === "files" ? nav.here() : { view: "files", path }), side: line ? `${path}:${line}` : path })],
      ...(line ? ([["Callers and uses", () => nav.go({ view: "symbol", path, line })]] as [string, () => void][]) : []),
      ["Impact of a change", () => nav.go({ view: "impact", path, line })],
      ...(line ? [] : ([["Documentation", () => nav.go({ view: "docs", path })], ["History", () => nav.go({ view: "history", path })]] as [string, () => void][])),
      ["Copy the path", () => void navigator.clipboard.writeText(line ? `${path}:${line}` : path)],
    ],
    [nav],
  );
}
export const Actions = ({ path, line, name }: { path: string; line?: number; name: string }) => <MenuButton label={`Actions for ${name}`} items={useActions()(path, line)} />;

