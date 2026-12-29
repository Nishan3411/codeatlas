"use client";

import { useEffect, useState } from "react";
import { api, setToken, useApi } from "@/lib/api";
import { To, useNav, VIEWS } from "@/lib/nav";
import type { Config, Repo } from "@/lib/types";
import { AskView } from "@/views/Ask";
import { DocsView } from "@/views/Docs";
import { FilesView } from "@/views/Files";
import { HomeView } from "@/views/Home";
import { ImpactView } from "@/views/Impact";
import { MapView } from "@/views/Map";
import { SearchView } from "@/views/Search";
import { SymbolView } from "@/views/Symbol";
import { Empty, Loading, plural, Problem } from "./ui";

const TITLES: Record<string, string> = { ask: "Ask", search: "Search", map: "Map", files: "Files", impact: "Impact", docs: "Docs" };

export function Shell() {
  const nav = useNav();
  const config = useApi<Config>("/api/config");
  const repos = useApi<Repo[]>(config.data ? "/api/repos" : null);
  const repo = repos.data?.find((r) => r.id === nav.repo) ?? null;
  const busy = repos.data?.some((r) => r.job?.status === "queued" || r.job?.status === "running") ?? false;

  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(repos.reload, 1000);
    return () => clearInterval(timer);
  }, [busy, repos.reload]);

  useEffect(() => {
    document.title = [repo && (TITLES[nav.view] ?? nav.get("line") ?? ""), repo?.name, "CodeAtlas"].filter(Boolean).join(" · ");
  }, [nav, repo]);

  if (config.error?.status === 401) return <TokenGate onReady={config.reload} />;

  let main;
  if (config.error || repos.error) main = <Problem error={(config.error ?? repos.error)!} retry={config.error ? config.reload : repos.reload} />;
  else if (!config.data || !repos.data) main = <Loading />;
  else if (nav.view === "home") main = <HomeView config={config.data} repos={repos.data} reload={repos.reload} />;
  else if (!repo)
    main = (
      <Empty title="This repository is not on the shelf">
        <p>It may have been removed.</p>
        <To place={{ repo: "" }}>All repositories</To>
      </Empty>
    );
  else if (!repo.indexed_at)
    main = (
      <Empty title={repo.job?.status === "failed" ? "Indexing failed" : "Still being surveyed"}>
        <p>{repo.job?.error ?? repo.job?.phase ?? "Waiting for the indexer."}</p>
        <To place={{ repo: "" }}>All repositories</To>
      </Empty>
    );
  else {
    const props = { repo, config: config.data, base: `/api/repos/${repo.id}` };
    // A finished re-index changes symbol ids, so views start afresh.
    const key = `${repo.id}-${repo.indexed_at}`;
    const View = { ask: AskView, search: SearchView, map: MapView, files: FilesView, impact: ImpactView, docs: DocsView, symbol: SymbolView }[nav.view];
    main = View ? <View key={key} {...props} /> : <Empty title="There is no such view" />;
  }

  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="top">
        <To place={{ repo: "" }} className="mark" aria-label="CodeAtlas, all repositories">
          <Rose />
          CodeAtlas
        </To>
        {repo && (
          <nav aria-label="Views">
            {VIEWS.map((v) => (
              <To key={v} place={{ view: v }} aria-current={nav.view === v ? "page" : undefined}>
                {TITLES[v]}
              </To>
            ))}
          </nav>
        )}
        <Theme />
      </header>
      {repo?.stats && <TitleBlock repo={repo} reload={repos.reload} />}
      <main id="main" tabIndex={-1}>
        {main}
      </main>
    </>
  );
}

export interface ViewProps {
  repo: Repo;
  config: Config;
  base: string;
}

/** What a chart states in its title block: what was surveyed, how much of it, and when. */
function TitleBlock({ repo, reload }: { repo: Repo; reload: () => void }) {
  const stats = repo.stats!;
  const busy = repo.job?.status === "queued" || repo.job?.status === "running";
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <div className="title-block">
      <strong>{repo.name}</strong>
      {repo.commit_sha && <span className="mono">{repo.commit_sha.slice(0, 10)}</span>}
      <span>{plural(stats.files, "file")}</span>
      <span>{plural(stats.lines, "line")}</span>
      <span>{plural(stats.symbols, "symbol")}</span>
      <span>surveyed {new Date(repo.indexed_at! * 1000).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</span>
      {stats.flags > 0 && (
        <To place={{ view: "files", flagged: 1 }} className="warn">
          {plural(stats.flags, "suspicious line")}
        </To>
      )}
      <button
        type="button"
        className="quiet"
        disabled={busy}
        onClick={() =>
          api(`/api/repos/${repo.id}/reindex`, { method: "POST" }).then(
            () => (setProblem(null), reload()),
            (e) => setProblem(e.message),
          )
        }
      >
        {busy ? (repo.job?.phase ?? "Queued") : "Survey again"}
      </button>
      {(problem ?? (repo.job?.status === "failed" && repo.job.error)) && <span className="warn">{problem ?? repo.job?.error}</span>}
    </div>
  );
}

function TokenGate({ onReady }: { onReady: () => void }) {
  const [wrong, setWrong] = useState(false);
  return (
    <main className="gate">
      <h1>
        <Rose /> CodeAtlas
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
          Open the atlas
        </button>
      </form>
    </main>
  );
}

function Theme() {
  const flip = () => {
    const root = document.documentElement;
    const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    root.dataset.theme = dark ? "light" : "dark";
    localStorage.setItem("codeatlas-theme", root.dataset.theme);
  };
  return (
    <button type="button" className="quiet theme" onClick={flip} aria-label="Switch between day and night chart">
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M9 2a7 7 0 0 1 0 14z" fill="currentColor" />
      </svg>
    </button>
  );
}

function Rose() {
  return (
    <svg width="24" height="24" viewBox="0 0 32 32" aria-hidden="true" className="rose">
      <path d="M16 2 19 13 30 16 19 19 16 30 13 19 2 16 13 13Z" className="rose-a" />
      <path d="M16 2 19 13 16 16ZM30 16 19 19 16 16ZM16 30 13 19 16 16ZM2 16 13 13 16 16Z" className="rose-b" />
    </svg>
  );
}
