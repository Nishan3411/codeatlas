"use client";

import { Actions, type ViewProps } from "@/components/Shell";
import { Code } from "@/components/Code";
import { Neighbourhood } from "@/components/Neighbourhood";
import { Certainty, day, Grow, Head, Kind, Load, plural, reflow } from "@/components/ui";
import { query, useApi } from "@/lib/api";
import { FileLink, SymbolLink, To, useNav } from "@/lib/nav";
import type { Edge, FullSymbol, History, SymbolPage } from "@/lib/types";

/** Links carry a position instead of an id, because ids change when the repository is indexed again. */
export function SymbolView({ base }: ViewProps) {
  const nav = useNav();
  const at = useApi<FullSymbol>(`${base}/at${query({ path: nav.get("path"), line: nav.get("line") })}`);
  const page = useApi<SymbolPage>(at.data ? `${base}/symbols/${at.data.id}` : null);
  return (
    <Load from={at}>
      {() => (
        <Load from={page}>
          {(s) => (
            <article className="symbol">
              <Head
                title={<span className="mono">{s.qualname}</span>}
                actions={
                  <>
                    <To place={{ view: "files", path: s.path, line: s.name_line }} className="button primary">
                      Open in the editor
                    </To>
                    <To place={{ view: "impact", path: s.path, line: s.name_line }} className="button">
                      What depends on it
                    </To>
                    <Actions path={s.path} line={s.name_line} name={s.qualname} />
                  </>
                }
              >
                <Kind kind={s.kind} /> in <FileLink path={s.path} line={s.name_line} />
              </Head>
              <div className="symbol-about">
                <pre className="signature" tabIndex={0}>
                  {s.signature}
                </pre>
                <dl className="counts">
                  <div>
                    <dd>{s.incoming.length}</dd>
                    <dt>used by</dt>
                  </div>
                  <div>
                    <dd>{s.outgoing.length}</dd>
                    <dt>uses</dt>
                  </div>
                  <div>
                    <dd>{s.end_line - s.start_line + 1}</dd>
                    <dt>lines</dt>
                  </div>
                </dl>
                {s.doc ? <p className="doc">{reflow(s.doc)}</p> : <p className="hint">Its authors left no comment.</p>}
                <Changes base={base} path={s.path} />
              </div>
              <section aria-labelledby="chart-title">
                <h2 id="chart-title">Neighbourhood</h2>
                <Neighbourhood path={`${base}/graph/symbol/${s.id}`} label={`Call graph around ${s.qualname}. The lists below have the same references.`} />
              </section>
              <div className="two">
                <References title="Used by" edges={s.incoming} side="src" />
                <References title="Uses" edges={s.outgoing} side="dst" />
              </div>
              <section aria-labelledby="source-title">
                <h2 id="source-title">Source</h2>
                <Code source={s.source} lang={s.lang} first={s.start_line} path={s.path} />
                {s.source_truncated && (
                  <p className="hint">
                    Cut after 400 lines. <FileLink path={s.path} line={s.start_line} /> has the rest.
                  </p>
                )}
              </section>
            </article>
          )}
        </Load>
      )}
    </Load>
  );
}

function Changes({ base, path }: { base: string; path: string }) {
  const history = useApi<History>(`${base}/history${query({ path })}`);
  const last = history.data?.commits[0];
  if (!last) return null;
  return (
    <p className="hint">
      Its file changed in {plural(history.data!.commits.length, "recent commit")}, last on {day(last.at)}: {last.subject}{" "}
      <To place={{ view: "history", path }}>All of them</To>
    </p>
  );
}

function References({ title, edges, side }: { title: string; edges: Edge[]; side: "src" | "dst" }) {
  return (
    <section>
      <h2>
        {title} <span className="count">{edges.length}</span>
      </h2>
      {edges.length === 0 ? (
        <p className="hint">{side === "src" ? "No reference found in this repository." : "Nothing from this repository."}</p>
      ) : (
        <ul className="refs">
          <Grow
            items={edges}
            render={(e) => (
              <li key={`${e.src.id}-${e.dst.id}-${e.kind}`}>
                <SymbolLink symbol={e[side]} />
                <span className="relation">{e.kind}</span>
                <Certainty level={e.confidence} />
                <FileLink path={e.path} line={e.lines[0]} />
                {e.lines.length > 1 && <span className="hint">and {e.lines.length - 1} more</span>}
                {e.candidates > 1 && <span className="hint">one of {e.candidates} candidates</span>}
              </li>
            )}
          />
        </ul>
      )}
    </section>
  );
}
