"use client";

import { Code } from "@/components/Code";
import { Actions, type ViewProps } from "@/components/Shell";
import { Empty, Head, Kind, Load, Segmented } from "@/components/ui";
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
      <Head title="Search">
        By name or by meaning. Identifiers are split, so <code>loadUser</code>, <code>load_user</code> and “load user” find the same function.
      </Head>
      <form
        className="search-form"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          const next = String(new FormData(event.currentTarget).get("q")).trim();
          if (next) nav.go({ view: "search", q: next, mode, tests });
        }}
      >
        <label htmlFor="q" className="sr-only">Search the code</label>
        <div className="join">
          <input id="q" name="q" type="search" autoFocus={!q} key={q} defaultValue={q} maxLength={300} spellCheck={false} placeholder="retry a failed request, or parse_url" />
          <button type="submit" className="primary">
            Search
          </button>
        </div>
        <div className="fields">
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
        <ul className="suggested">
          {["retry a failed request", "read the configuration", "check a password", "close the connection"].map((s) => (
            <li key={s}>
              <To place={{ view: "search", q: s }}>{s}</To>
            </li>
          ))}
        </ul>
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
                    <h2>
                      <SymbolLink symbol={s} />
                    </h2>
                    <FileLink path={s.path} line={s.name_line} />
                    <span className="ranks">
                      {lexical_rank !== null && `words #${lexical_rank}`}
                      {lexical_rank !== null && semantic_rank !== null && ", "}
                      {semantic_rank !== null && `meaning #${semantic_rank}`}
                    </span>
                    <Actions path={s.path} line={s.name_line} name={s.qualname} />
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
