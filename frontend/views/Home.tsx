"use client";

import { useState } from "react";
import { Empty, plural, Segmented } from "@/components/ui";
import { api } from "@/lib/api";
import { To } from "@/lib/nav";
import type { Config, Repo } from "@/lib/types";

export function HomeView({ config, repos, reload }: { config: Config; repos: Repo[]; reload: () => void }) {
  return (
    <div className="home">
      <section aria-labelledby="shelf">
        <h1 id="shelf">Repositories</h1>
        {repos.length === 0 ? (
          <Empty title="Nothing surveyed yet">
            <p>Add a repository to search it, see how its parts depend on each other and ask what a change would reach.</p>
          </Empty>
        ) : (
          <ul className="shelf">
            {repos.map((r) => (
              <Sheet key={r.id} repo={r} reload={reload} />
            ))}
          </ul>
        )}
      </section>
      <aside aria-labelledby="add">
        <h2 id="add">Add a repository</h2>
        <Add config={config} reload={reload} />
        <h2>What runs here</h2>
        <dl className="facts">
          <div>
            <dt>Semantic search</dt>
            <dd>
              {config.embedder === null
                ? "Off: no model weights. Search is lexical."
                : config.embedder_kind === "hashing"
                  ? "Hashed words, a stand-in without a model. It knows no synonyms."
                  : config.embedder.split("@")[0]}
            </dd>
          </div>
          <div>
            <dt>Answers</dt>
            <dd>
              {config.llm.enabled
                ? `Written by ${config.llm.model}, citations checked here. Source excerpts are sent to Anthropic.`
                : "Composed locally from the index. No language model, nothing leaves this machine."}
            </dd>
          </div>
        </dl>
      </aside>
    </div>
  );
}

function Sheet({ repo, reload }: { repo: Repo; reload: () => void }) {
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const job = repo.job;
  const busy = job?.status === "queued" || job?.status === "running";
  const act = (method: string, path = "") =>
    api(`/api/repos/${repo.id}${path}`, { method }).then(
      () => (setProblem(null), reload()),
      (e) => setProblem(e.message),
    );
  const total = repo.stats?.languages.reduce((sum, l) => sum + l.lines, 0) ?? 0;
  return (
    <li className="sheet">
      <div className="sheet-head">
        <h2>{repo.indexed_at ? <To place={{ repo: repo.id, view: "ask" }}>{repo.name}</To> : repo.name}</h2>
        <span className="mono">{repo.commit_sha?.slice(0, 10) ?? (repo.kind === "local" ? "local folder" : "")}</span>
      </div>
      <p className="mono source">{repo.source}</p>
      {repo.stats && (
        <p className="soundings">
          {plural(repo.stats.files, "file")}, {plural(repo.stats.lines, "line")}, {plural(repo.stats.symbols, "symbol")},{" "}
          {plural(repo.stats.graph.edges, "reference")}.{" "}
          {repo.stats.languages.map((l) => `${l.lang} ${total ? Math.round((l.lines / total) * 100) : 0}%`).join(", ")}
        </p>
      )}
      {busy && (
        <div role="status">
          <p>{job.phase ?? "Waiting for the indexer"}</p>
          <progress max={job.total || undefined} value={job.total ? job.done : undefined} aria-label="Indexing progress" />
        </div>
      )}
      {job?.status === "failed" && <p className="warn">{job.error}</p>}
      {problem && (
        <p className="warn" role="alert">
          {problem}
        </p>
      )}
      <div className="actions">
        {repo.indexed_at && (
          <>
            <To place={{ repo: repo.id, view: "ask" }} className="button">
              Ask
            </To>
            <To place={{ repo: repo.id, view: "map" }} className="button">
              Map
            </To>
          </>
        )}
        {!busy && (
          <button type="button" className="quiet" onClick={() => act("POST", "/reindex")}>
            Survey again
          </button>
        )}
        {asking ? (
          <>
            <button type="button" className="danger" onClick={() => act("DELETE")}>
              Remove the index
            </button>
            <button type="button" className="quiet" onClick={() => setAsking(false)}>
              Keep
            </button>
          </>
        ) : (
          <button type="button" className="quiet" onClick={() => setAsking(true)}>
            Remove
          </button>
        )}
      </div>
    </li>
  );
}

function Add({ config, reload }: { config: Config; reload: () => void }) {
  const [kind, setKind] = useState<"url" | "path">("url");
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const body = kind === "url" ? { url: data.get("source"), ref: data.get("ref") || null } : { path: data.get("source") };
        setSending(true);
        await api("/api/repos", { method: "POST", body }).then(
          () => (setProblem(null), form.reset(), reload()),
          (e) => setProblem(e.message),
        );
        setSending(false);
      }}
    >
      {config.local_folders && (
        <Segmented
          label="Where it is"
          value={kind}
          onChange={(k) => (setKind(k), setProblem(null))}
          options={[
            { value: "url", label: "Git URL" },
            { value: "path", label: "Local folder" },
          ]}
        />
      )}
      <label htmlFor="source">{kind === "url" ? "Repository URL" : "Absolute path"}</label>
      <input
        id="source"
        name="source"
        type="text"
        required
        spellCheck={false}
        autoComplete="off"
        placeholder={kind === "url" ? "https://github.com/pallets/flask" : "/Users/me/projects/shop"}
        aria-invalid={problem !== null}
        aria-describedby="source-help"
      />
      <p id="source-help" className={problem ? "field-error" : "hint"} role={problem ? "alert" : undefined}>
        {problem ?? (kind === "url" ? `Hosts: ${config.git_hosts.join(", ")}. Cloned shallowly, read, then deleted. Nothing in it is run.` : "Must be inside a folder allowed by CODEATLAS_LOCAL_ROOTS.")}
      </p>
      {kind === "url" && (
        <>
          <label htmlFor="ref">Branch or tag, optional</label>
          <input id="ref" name="ref" type="text" spellCheck={false} autoComplete="off" />
        </>
      )}
      <button type="submit" className="primary" disabled={sending}>
        {sending ? "Adding" : "Survey it"}
      </button>
    </form>
  );
}
