"use client";

import { Galaxy } from "@/components/Galaxy";
import type { ViewProps } from "@/components/Shell";
import { day, Head, Kind, Load, plural } from "@/components/ui";
import { useApi } from "@/lib/api";
import { FileLink, To, useNav } from "@/lib/nav";
import type { Architecture, Definitions, GalaxyData, History } from "@/lib/types";
import { Languages } from "./Home";

export function OverviewView({ base, repo }: ViewProps) {
  const nav = useNav();
  const sky = useApi<GalaxyData>(`${base}/galaxy`);
  const map = useApi<Architecture>(`${base}/architecture`);
  const used = useApi<Definitions>(`${base}/definitions?limit=7`);
  const bare = useApi<Definitions>(`${base}/definitions?limit=1&undocumented=true`);
  const history = useApi<History>(`${base}/history`);
  const stats = repo.stats!;
  const back = map.data?.edges.filter((e) => e.back) ?? [];
  const calls = stats.graph.references;
  const unresolved = calls.calls ? Math.round(((calls.calls_unresolved ?? 0) / calls.calls) * 100) : 0;
  const hot = history.data?.files.filter((f) => !f.is_test).slice(0, 6) ?? [];
  return (
    <div className="overview">
      <Head
        title={repo.name}
        actions={
          <>
            <To place={{ view: "files" }} className="button">
              Open the code
            </To>
            <To place={{ view: "map" }} className="button">
              Open the architecture
            </To>
          </>
        }
      >
        {plural(stats.files, "file")}, {plural(stats.lines, "line")}. {plural(stats.symbols, "definition")} and {plural(stats.graph.edges, "reference")} between them.
      </Head>
      <form
        className="ask-bar"
        onSubmit={(e) => {
          e.preventDefault();
          const q = String(new FormData(e.currentTarget).get("q")).trim();
          if (q.length > 2) nav.go({ view: "ask", q });
        }}
      >
        <label htmlFor="overview-q" className="sr-only">
          Question about the code
        </label>
        <input id="overview-q" name="q" maxLength={500} autoComplete="off" placeholder="Where is … implemented, and what is affected if I change it?" />
        <button type="submit" className="primary">
          Ask
        </button>
      </form>
      <div className="overview-sky">
        <Load from={sky} label="Placing the files">
          {(data) => <Galaxy data={data} compact />}
        </Load>
      </div>
      <Languages stats={stats} />
      <div className="columns">
        <section>
          <h2>
            <To place={{ view: "functions" }}>Used from the most places</To>
          </h2>
          <Load from={used}>
            {(d) => (
              <ul className="ranked">
                {d.rows.map((s) => (
                  <li key={s.id}>
                    <b>{s.used_by}</b>
                    <Kind kind={s.kind} short />
                    <To className="code-link" place={{ view: "symbol", path: s.path, line: s.name_line }}>
                      {s.qualname}
                    </To>
                  </li>
                ))}
              </ul>
            )}
          </Load>
        </section>
        <section>
          <h2>
            <To place={{ view: "history" }}>Changed most often</To>
          </h2>
          <Load from={history}>
            {(h) =>
              hot.length ? (
                <>
                  <ul className="ranked">
                    {hot.map((f) => (
                      <li key={f.path}>
                        <b>{f.commits}</b>
                        <FileLink path={f.path} />
                      </li>
                    ))}
                  </ul>
                  <p className="hint">
                    commits among the last {h.commits.length}, since {day(h.commits.at(-1)!.at)}
                  </p>
                </>
              ) : (
                <p className="hint">{h.recorded ? "This source has no history that could be read." : "This index was made before CodeAtlas read histories. Read the repository again to get one."}</p>
              )
            }
          </Load>
        </section>
        <section>
          <h2>Worth knowing</h2>
          <dl className="facts">
            <div>
              <dt>
                <To place={{ view: "map" }}>Cycles between folders</To>
              </dt>
              <dd>{map.data ? (back.length ? `${plural(back.length, "dependency")}`.replace("dependencys", "dependencies") + (back.length === 1 ? " closes one" : " close one") : "None") : "…"}</dd>
            </div>
            <div>
              <dt>
                <To place={{ view: "functions", bare: 1 }}>Public, without a comment</To>
              </dt>
              <dd>{bare.data ? plural(bare.data.total, "definition") : "…"}</dd>
            </div>
            <div>
              <dt>Calls that could not be followed</dt>
              <dd>{unresolved}%</dd>
            </div>
            <div>
              <dt>
                <To place={{ view: "files", flagged: 1 }}>Suspicious lines</To>
              </dt>
              <dd>{stats.flags || "None"}</dd>
            </div>
            <div>
              <dt>Test files</dt>
              <dd>
                {stats.test_files.toLocaleString("en")} of {stats.files.toLocaleString("en")}
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
  );
}
