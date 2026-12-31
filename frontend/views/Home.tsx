"use client";

import { useState } from "react";
import { Icon } from "@/components/icons";
import { Globe } from "@/components/Globe";
import type { MainProps } from "@/components/Shell";
import { Confirm, day, Empty, Head, MenuButton, plural, useSay } from "@/components/ui";
import { api } from "@/lib/api";
import { langName, LANGS } from "@/lib/galaxy";
import { To, useNav } from "@/lib/nav";
import { setPrefs, useStored } from "@/lib/store";
import type { Repo, Stats } from "@/lib/types";

const STEPS: [string, string, string][] = [
  ["read", "Open a file", "Underlined names lead to their definition."],
  ["ask", "Ask a question", "Every statement in the answer names a line."],
  ["impact", "Trace a change", "See what depends on a function before you touch it."],
];

export function HomeView({ repos, reload }: MainProps) {
  const [prefs] = useStored("prefs");
  const [done] = useStored("done");
  const ready = repos.find((r) => r.indexed_at);
  const left = STEPS.filter(([id]) => !done.includes(id));
  return (
    <div className="home">
      <Head
        title="Repositories"
        actions={
          <To place={{ view: "import" }} className="button primary">
            <Icon name="plus" size={18} /> Add a repository
          </To>
        }
      />
      {repos.length === 0 ? (
        <Empty title="Nothing is indexed yet">
          <p>Add a repository to search it, see how its parts depend on each other and ask what a change would reach. Flask is a good first one: 83 files, read in a few seconds.</p>
          <To place={{ view: "import", url: "https://github.com/pallets/flask" }} className="button primary">
            Start with Flask
          </To>
        </Empty>
      ) : (
        <ul className="shelf">
          {repos.map((r) => (
            <Row key={r.id} repo={r} reload={reload} />
          ))}
        </ul>
      )}
      {ready && prefs.steps && left.length > 0 && (
        <section className="steps" aria-labelledby="steps">
          <div>
            <h2 id="steps">First steps</h2>
            <button type="button" className="quiet" onClick={() => setPrefs({ steps: false })}>
              Hide this
            </button>
          </div>
          <ol>
            {STEPS.map(([id, name, why]) => (
              <li key={id} data-done={done.includes(id) || undefined}>
                <Icon name={done.includes(id) ? "check" : "right"} size={18} />
                <div>
                  <To place={{ repo: ready.id, view: id === "read" ? "files" : id === "ask" ? "ask" : "impact" }}>{name}</To>
                  {done.includes(id) && <span className="sr-only"> (done)</span>}
                  <p>{why}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}

export function Languages({ stats }: { stats: Stats }) {
  const total = stats.languages.reduce((sum, l) => sum + l.lines, 0) || 1;
  return (
    <div className="languages">
      <div aria-hidden="true">
        {stats.languages.map((l) => (
          <i key={l.lang} className={`l-${l.lang}`} style={{ flexGrow: l.lines }} />
        ))}
      </div>
      <p>
        {stats.languages.map((l) => (
          <span key={l.lang}>
            <i className={`lang l-${l.lang}`} aria-hidden="true" /> {LANGS[l.lang] ? langName(l.lang) : l.lang} {Math.round((l.lines / total) * 100)}%
          </span>
        ))}
      </p>
    </div>
  );
}

function Row({ repo, reload }: { repo: Repo; reload: () => void }) {
  const nav = useNav();
  const say = useSay();
  const [asking, setAsking] = useState(false);
  const job = repo.job;
  const busy = job?.status === "queued" || job?.status === "running";
  const act = (method: string, path: string, then: string) =>
    api(`/api/repos/${repo.id}${path}`, { method }).then(
      () => (say(then), reload()),
      (e) => say(e.message),
    );
  const stats = repo.stats;
  return (
    <li>
      <Globe id={repo.id} at={repo.indexed_at} />
      <div className="shelf-name">
        <h2>{repo.indexed_at ? <To place={{ repo: repo.id, view: "overview" }}>{repo.name}</To> : repo.name}</h2>
        <p className="path-link">{repo.source}</p>
      </div>
      {busy ? (
        <div className="shelf-job" role="status">
          <p>{job.phase || "Waiting for the indexer"}</p>
          <progress max={job.total || undefined} value={job.total ? job.done : undefined} aria-label={`Indexing ${repo.name}`} />
        </div>
      ) : job?.status === "failed" ? (
        <p className="warn shelf-job">{job.error}</p>
      ) : (
        stats && (
          <>
            <dl>
              <div>
                <dt>files</dt>
                <dd>{stats.files.toLocaleString("en")}</dd>
              </div>
              <div>
                <dt>lines</dt>
                <dd>{stats.lines.toLocaleString("en")}</dd>
              </div>
              <div>
                <dt>definitions</dt>
                <dd>{stats.symbols.toLocaleString("en")}</dd>
              </div>
              <div>
                <dt>references</dt>
                <dd>{stats.graph.edges.toLocaleString("en")}</dd>
              </div>
            </dl>
            <Languages stats={stats} />
          </>
        )
      )}
      <div className="shelf-end">
        <span className="hint">
          {repo.indexed_at && `read ${day(repo.indexed_at)}`}
          {repo.commit_sha && (
            <>
              <br />
              <span className="mono">{repo.commit_sha.slice(0, 10)}</span>
            </>
          )}
        </span>
        <MenuButton
          label={`Actions for ${repo.name}`}
          items={[
            ...(repo.indexed_at
              ? ([
                  ["Open", () => nav.go({ repo: repo.id, view: "overview" })],
                  ["Ask a question", () => nav.go({ repo: repo.id, view: "ask" })],
                ] as [string, () => void][])
              : []),
            ...(busy ? [] : ([["Read again", () => void act("POST", "/reindex", `Reading ${repo.name} again.`)]] as [string, () => void][])),
            ["Remove", () => setAsking(true)],
          ]}
        />
      </div>
      {asking && (
        <Confirm title={`Remove ${repo.name}?`} yes="Remove the index" onYes={() => void act("DELETE", "", `${repo.name} is removed.`)} onClose={() => setAsking(false)}>
          The index with {plural(stats?.files ?? 0, "file")} is deleted from this computer. The repository itself is not touched, and you can add it again.
        </Confirm>
      )}
    </li>
  );
}
