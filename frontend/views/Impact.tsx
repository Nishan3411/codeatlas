"use client";

import { useEffect, useState } from "react";
import type { ViewProps } from "@/components/Shell";
import { Rings } from "@/components/Rings";
import { Certainty, CertaintyLegend, Empty, Grow, Head, Kind, Load, plural, Segmented } from "@/components/ui";
import { api, query, useApi } from "@/lib/api";
import { FileLink, SymbolLink, To, useNav } from "@/lib/nav";
import { csv, save, tick } from "@/lib/store";
import type { AffectedFile, Confidence, FullSymbol, Impact } from "@/lib/types";

export function ImpactView({ base }: ViewProps) {
  const nav = useNav();
  const path = nav.get("path");
  const line = nav.get("line");
  const depth = nav.get("depth") ?? "5";
  const level = (nav.get("level") ?? "name") as Confidence;
  // With a line the subject is the symbol there, without one it is the whole file.
  const at = useApi<FullSymbol>(path && line ? `${base}/at${query({ path, line })}` : null);
  const subject = path && !line ? { path } : at.data ? { symbol: at.data.id } : null;
  const impact = useApi<Impact>(subject ? `${base}/impact${query({ ...subject, depth, min_confidence: level })}` : null);
  const set = (change: object) => nav.replace({ view: "impact", path, line, depth, level, ...change });
  return (
    <div className="impact">
      <Head title="Change impact">Everything that calls or uses it, directly or through others, with the line that proves each step.</Head>
      <Picker base={base} />
      {!path && (
        <p className="hint">
          Not sure where to begin? <To place={{ view: "functions" }}>The list of functions</To> starts with those that are used the most.
        </p>
      )}
      {path && (
        <div className="fields">
          <Segmented
            label="Steps away"
            value={depth}
            onChange={(d) => set({ depth: d })}
            options={["1", "2", "3", "5", "10"].map((d) => ({ value: d, label: d }))}
          />
          <Segmented<Confidence>
            label="Weakest reference to follow"
            value={level}
            onChange={(l) => set({ level: l })}
            options={[
              { value: "name", label: "Name only" },
              { value: "import", label: "Import" },
              { value: "exact", label: "Exact" },
            ]}
          />
        </div>
      )}
      {at.error ? <Load from={at}>{() => null}</Load> : <Load from={impact} label="Following references">{(data) => <Report data={data} />}</Load>}
    </div>
  );
}

function Picker({ base }: { base: string }) {
  const nav = useNav();
  const [choices, setChoices] = useState<FullSymbol[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        const name = String(new FormData(event.currentTarget).get("name")).trim();
        if (!name) return;
        setProblem(null);
        setChoices(null);
        if (/\.(pyi?|[cm]?jsx?|tsx?|go|java)$/.test(name)) return nav.go({ view: "impact", path: name });
        await api<FullSymbol[]>(`${base}/symbols${query({ name })}`).then(
          (found) => {
            if (found.length === 1) nav.go({ view: "impact", path: found[0]!.path, line: found[0]!.name_line });
            else if (found.length) setChoices(found);
            else setProblem(`Nothing here is called ${name}. Try the search view for a description.`);
          },
          (e) => setProblem(e.message),
        );
      }}
    >
      <label htmlFor="name">Function, class or file path</label>
      <div className="join">
        <input id="name" name="name" type="text" spellCheck={false} autoComplete="off" placeholder="UserStore.find_user, or src/app/auth.py" aria-invalid={problem !== null} aria-describedby="name-error" />
        <button type="submit" className="primary">
          Trace
        </button>
      </div>
      <p id="name-error" className="field-error" role="alert">
        {problem}
      </p>
      {choices && (
        <div className="choices">
          <p>{choices.length} definitions have that name. Which one?</p>
          <ul>
            {choices.map((s) => (
              <li key={s.id}>
                <Kind kind={s.kind} />{" "}
                <To place={{ view: "impact", path: s.path, line: s.name_line }} onClick={() => setChoices(null)}>
                  {s.qualname}
                </To>{" "}
                <span className="mono">{s.path}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </form>
  );
}

function Report({ data }: { data: Impact }) {
  const target = data.targets[0];
  const s = data.summary;
  const depths = [...new Set(data.dependents.map((d) => d.depth))];
  useEffect(() => tick("impact"), []);
  const table = () =>
    csv([
      ["steps", "certainty", "definition", "relation", "through", "file", "line"],
      ...data.dependents.map((d) => [d.depth, d.confidence, d.symbol.qualname, d.relation, d.via.qualname, d.evidence.path, d.evidence.line]),
    ]);
  return (
    <>
      <header className="subject">
        <h2>
          {target && (
            <>
              <Kind kind={target.kind === "module" ? "file" : target.kind} />{" "}
              {target.kind === "module" ? <FileLink path={target.path} /> : <SymbolLink symbol={target} />}
            </>
          )}
        </h2>
        {target && target.kind !== "module" && <FileLink path={target.path} line={target.name_line} />}
        {s.dependents > 0 && (
          <button type="button" onClick={() => save(`impact-${target?.name ?? "file"}.csv`, table(), "text/csv")}>
            Export CSV
          </button>
        )}
      </header>
      <dl className="counts">
        <div>
          <dd>{s.files}</dd>
          <dt>source files</dt>
        </div>
        <div>
          <dd>{s.test_files}</dd>
          <dt>test files</dt>
        </div>
        <div>
          <dd>{s.dependents.toLocaleString("en")}</dd>
          <dt>dependents within {plural(s.max_depth, "step")}</dt>
        </div>
      </dl>
      {s.dependents === 0 ? (
        <Empty title="No dependents found">
          <p>Nothing in this repository is known to use it. Reflection, configuration by name and outside callers are invisible here.</p>
        </Empty>
      ) : (
        <>
          <div className="reach">
            {s.files + s.test_files > 0 ? <Rings data={data} /> : <p className="lead">Everything that uses it is in the same file. No other file is affected directly.</p>}
            <div>
              <Split by={s.by_confidence} total={s.dependents} />
              <CertaintyLegend />
            </div>
          </div>
          {s.truncated && <p className="warn">The search stopped at its size limit, so there is more than this.</p>}
          <div className="two">
            <Files title="Source files" files={data.files} />
            <Files title="Tests to run" files={data.tests} />
          </div>
          <section>
            <h3>Step by step</h3>
            {depths.map((depth) => {
              const here = data.dependents.filter((d) => d.depth === depth);
              return (
                <details key={depth} open={depth === 1}>
                  <summary>
                    {depth === 1 ? "Direct" : `${depth} steps away`} <span className="count">{here.length}</span>
                  </summary>
                  <ul className="refs">
                    <Grow
                      items={here}
                      render={(d) => (
                        <li key={d.symbol.id}>
                          <SymbolLink symbol={d.symbol} />
                          <span className="relation">
                            {d.relation} <SymbolLink symbol={d.via}>{d.via.name}</SymbolLink>
                          </span>
                          <Certainty level={d.confidence} />
                          <FileLink path={d.evidence.path} line={d.evidence.line} />
                        </li>
                      )}
                    />
                  </ul>
                </details>
              );
            })}
          </section>
        </>
      )}
      {data.importers.length > 0 && (
        <details>
          <summary>
            Files that load this code on import <span className="count">{s.importing_files}</span>
          </summary>
          <p className="hint">An upper bound: loading a module does not mean using what changed in it.</p>
          <ul className="refs">
            <Grow
              items={data.importers}
              render={(f) => (
                <li key={f.path}>
                  <FileLink path={f.path} /> <span className="hint">{f.depth === 1 ? "directly" : `${f.depth} imports away`}</span>
                </li>
              )}
            />
          </ul>
        </details>
      )}
    </>
  );
}

/** How much of the result rests on which kind of evidence. */
function Split({ by, total }: { by: Record<Confidence, number>; total: number }) {
  const levels = (["exact", "import", "name"] as const).filter((l) => by[l] > 0);
  return (
    <div className="split">
      <div className="split-bar" aria-hidden="true">
        {levels.map((l) => (
          <span key={l} className={l} style={{ flexGrow: by[l] }} />
        ))}
      </div>
      <p>
        {levels.map((l) => (
          <span key={l}>
            <Certainty level={l} /> {by[l].toLocaleString("en")} ({Math.round((by[l] / total) * 100)}%)
          </span>
        ))}
      </p>
    </div>
  );
}

function Files({ title, files }: { title: string; files: AffectedFile[] }) {
  return (
    <section>
      <h3>
        {title} <span className="count">{files.length}</span>
      </h3>
      {files.length === 0 && <p className="hint">None found.</p>}
      <ul className="refs">
        <Grow
          items={files}
          render={(f) => (
            <li key={f.path}>
              <FileLink path={f.path} line={f.line} />
              <Certainty level={f.confidence} />
              <span className="hint">
                {f.relation} {f.via}, {f.depth === 1 ? "directly" : `${f.depth} steps away`}
              </span>
            </li>
          )}
        />
      </ul>
    </section>
  );
}
