"use client";

import { useState } from "react";
import type { MainProps } from "@/components/Shell";
import { Head, Segmented } from "@/components/ui";
import { api } from "@/lib/api";
import { To, useNav } from "@/lib/nav";
import type { Repo } from "@/lib/types";

const EXAMPLES: [string, string][] = [
  ["https://github.com/pallets/flask", "Python web framework, 83 files"],
  ["https://github.com/getredash/redash", "Dashboards, Python and TypeScript, 970 files"],
  ["https://github.com/gin-gonic/gin", "Go web framework"],
  ["https://github.com/google/gson", "Java library for JSON"],
];
/** What the indexer reports while it works, in its order. */
const PHASES: [RegExp, string][] = [
  [/clon|history/i, "Fetch the code and the recent commits"],
  [/scan/, "Choose the source files"],
  [/pars/, "Read every file"],
  [/resolv/, "Follow each name to its definition"],
  [/embed/, "Prepare the search by meaning"],
  [/sav/, "Save the index"],
];

export function ImportView({ config, repos, reload }: MainProps) {
  const nav = useNav();
  const [kind, setKind] = useState<"url" | "path">("url");
  const [source, setSource] = useState(nav.get("url") ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const repo = repos.find((r) => r.id === added);
  return (
    <div className="import">
      <Head title="Add a repository">The code is read, never run. The clone is deleted afterwards; the index stays on this computer.</Head>
      <div className="import-body">
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            const ref = new FormData(event.currentTarget).get("ref") || null;
            setSending(true);
            setAdded(null);
            await api<Repo>("/api/repos", { method: "POST", body: kind === "url" ? { url: source.trim(), ref } : { path: source.trim() } }).then(
              (r) => (setProblem(null), setAdded(r.id), reload()),
              (e) => setProblem(e.message),
            );
            setSending(false);
          }}
        >
          {config.local_folders && (
            <Segmented
              label="Where it is"
              value={kind}
              onChange={(k) => (setKind(k), setProblem(null), setSource(""))}
              options={[
                { value: "url", label: "Git URL" },
                { value: "path", label: "Local folder" },
              ]}
            />
          )}
          <div className="field">
            <label htmlFor="source">{kind === "url" ? "Repository URL" : "Absolute path"}</label>
            <input
              id="source"
              type="text"
              required
              spellCheck={false}
              autoComplete="off"
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder={kind === "url" ? "https://github.com/owner/name" : "/Users/me/projects/shop"}
              aria-invalid={problem !== null}
              aria-describedby="source-help"
            />
            <p id="source-help" className={problem ? "field-error" : "hint"} role={problem ? "alert" : undefined}>
              {problem ?? (kind === "url" ? `Hosts: ${config.git_hosts.join(", ")}. A private repository on GitHub needs a token on the server.` : "It must be inside a folder allowed by CODEATLAS_LOCAL_ROOTS.")}
            </p>
          </div>
          {kind === "url" && (
            <div className="field">
              <label htmlFor="ref">Branch or tag (optional)</label>
              <input id="ref" name="ref" type="text" spellCheck={false} autoComplete="off" />
            </div>
          )}
          <button type="submit" className="primary" disabled={sending}>
            {sending ? "Adding" : "Read this repository"}
          </button>
        </form>
        {repo ? (
          <Progress repo={repo} />
        ) : (
          kind === "url" && (
            <section>
              <h2>Public repositories to try</h2>
              <ul className="refs">
                {EXAMPLES.map(([url, what]) => (
                  <li key={url}>
                    <button type="button" className="quiet" onClick={() => (setSource(url), setProblem(null))}>
                      {url.replace("https://github.com/", "")}
                    </button>
                    <span className="hint">{what}</span>
                  </li>
                ))}
              </ul>
            </section>
          )
        )}
      </div>
    </div>
  );
}

function Progress({ repo }: { repo: Repo }) {
  const job = repo.job;
  const done = job?.status === "done";
  const failed = job?.status === "failed";
  const at = done ? PHASES.length : PHASES.findIndex(([test]) => test.test(job?.phase ?? ""));
  return (
    <section className="progress" aria-label="Progress" role="status">
      <h2>{repo.name}</h2>
      {failed ? (
        <p className="warn">{job.error}</p>
      ) : (
        <ol>
          {PHASES.map(([, name], i) => (
            <li key={name} data-state={i < at ? "done" : i === at ? "now" : undefined} aria-current={i === at ? "step" : undefined}>
              {name}
              {i === at && job && job.total > 0 && (
                <span>
                  {job.done.toLocaleString("en")} of {job.total.toLocaleString("en")}
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
      {done && (
        <>
          <p className="hint">{job.phase}</p>
          <To place={{ repo: repo.id, view: "overview" }} className="button primary">
            Open it
          </To>
        </>
      )}
    </section>
  );
}
