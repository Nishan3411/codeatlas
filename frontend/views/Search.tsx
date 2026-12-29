"use client";

import type { ViewProps } from "@/components/Shell";
import { Code } from "@/components/Code";
import { Empty, Kind, Load, Segmented } from "@/components/ui";
import { query, useApi } from "@/lib/api";
import { FileLink, SymbolLink, To, useNav } from "@/lib/nav";
import type { SearchPage } from "@/lib/types";

type Mode = "hybrid" | "lexical" | "semantic";

export function SearchView({ base, config }: ViewProps) {
  const nav = useNav();
  const q = nav.get("q") ?? "";
  const mode = (nav.get("mode") ?? "hybrid") as Mode;
  const tests = nav.get("tests");
  const found = useApi<SearchPage>(q ? `${base}/search${query({ q, mode, limit: 25, tests })}` : null);
  return (
    <div className="search">
      <form
        className="search-form"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          const next = String(new FormData(event.currentTarget).get("q")).trim();
          if (next) nav.go({ view: "search", q: next, mode, tests });
        }}
      >
        <label htmlFor="q">Search by name or by meaning</label>
        <div className="join">
          <input id="q" name="q" type="search" key={q} defaultValue={q} maxLength={300} spellCheck={false} placeholder="retry a failed request, or parse_url" />
          <button type="submit" className="primary">
            Search
          </button>
        </div>
        <div className="controls">
          <Segmented<Mode>
            label="Rank by"
            value={mode}
            onChange={(m) => nav.replace({ view: "search", q, mode: m, tests })}
            options={[
              { value: "hybrid", label: "Both" },
              { value: "lexical", label: "Words" },
              { value: "semantic", label: "Meaning" },
            ]}
          />
          <Segmented<string>
            label="Test code"
            value={tests ?? "auto"}
            onChange={(t) => nav.replace({ view: "search", q, mode, tests: t === "auto" ? null : t })}
            options={[
              { value: "auto", label: "Ranked lower" },
              { value: "true", label: "Equal" },
              { value: "false", label: "Hidden" },
            ]}
          />
        </div>
        {config.embedder === null && <p className="hint">Meaning is unavailable: no embedding model is installed on the server.</p>}
      </form>
      {!q && (
        <Empty title="Search the code">
          <p>
            Identifiers are split, so <code>loadUser</code>, <code>load_user</code> and “load user” find the same function.
          </p>
        </Empty>
      )}
      <Load from={found} label="Searching">
        {(page) =>
          page.results.length === 0 ? (
            <Empty title="Nothing matches">
              <p>{mode === "semantic" && !page.semantic_available ? "This index has no vectors for the current model." : "Try other words, or fewer."}</p>
            </Empty>
          ) : (
            <ol className="results">
              {page.results.map(({ symbol: s, snippet, lexical_rank, semantic_rank }) => (
                <li key={s.id}>
                  <div className="result-head">
                    <Kind kind={s.kind} />
                    <SymbolLink symbol={s} />
                    <FileLink path={s.path} line={s.name_line} />
                    <span className="ranks">
                      {lexical_rank !== null && `words #${lexical_rank}`}
                      {lexical_rank !== null && semantic_rank !== null && ", "}
                      {semantic_rank !== null && `meaning #${semantic_rank}`}
                    </span>
                    <To place={{ view: "impact", path: s.path, line: s.name_line }} className="aside-link" aria-label={`Impact of ${s.qualname}`}>
                      impact
                    </To>
                  </div>
                  <Code source={snippet} lang={s.lang} first={s.start_line} path={s.path} />
                </li>
              ))}
            </ol>
          )
        }
      </Load>
    </div>
  );
}
