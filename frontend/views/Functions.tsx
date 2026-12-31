"use client";

import { useEffect, useState } from "react";
import { Actions, type ViewProps } from "@/components/Shell";
import { Empty, Head, Kind, Load, plural, useSay } from "@/components/ui";
import { api, query, useApi } from "@/lib/api";
import { FileLink, SymbolLink, useNav } from "@/lib/nav";
import { csv, peek, put, save, useStored } from "@/lib/store";
import type { Definitions } from "@/lib/types";

const PAGE = 50;
const KINDS = ["function", "method", "class", "interface", "type", "object", "enum", "variable"];
const COLUMNS: [string, string, string][] = [
  ["name", "Definition", ""],
  ["used_by", "Used by", "right"],
  ["uses", "Uses", "right wide"],
  ["lines", "Lines", "right wide"],
  ["path", "File", ""],
];

export function FunctionsView({ base, repo }: ViewProps) {
  const nav = useNav();
  const say = useSay();
  const [lists] = useStored("lists");
  const q = nav.get("q") ?? "";
  const kind = nav.get("kind");
  const sort = nav.get("sort") ?? "used_by";
  const tests = nav.get("tests") === "true";
  const bare = nav.get("bare") === "1";
  const page = Math.max(0, Number(nav.get("page") ?? 1) - 1) || 0;
  const [text, setText] = useState(q);
  const filter = { q, kind, tests, undocumented: bare, sort };
  const found = useApi<Definitions>(`${base}/definitions${query({ ...filter, offset: page * PAGE, limit: PAGE })}`);
  const [last, setLast] = useState<Definitions | null>(null);
  useEffect(() => {
    if (found.data) setLast(found.data);
  }, [found.data]);
  const set = (change: Record<string, string | null>) => nav.replace(nav.here({ page: null, ...change }));
  useEffect(() => setText(q), [q]);
  useEffect(() => {
    if (text === q) return;
    const wait = setTimeout(() => set({ q: text || null }), 200);
    return () => clearTimeout(wait);
  });
  const now = new URLSearchParams(Object.entries({ q, kind: kind ?? "", tests: tests ? "true" : "", bare: bare ? "1" : "", sort: sort === "used_by" ? "" : sort }).filter(([, v]) => v)).toString();
  const known = lists.find((l) => l.query === now);
  const exportAll = async () => {
    const rows = [];
    for (let offset = 0; ; offset += 500) {
      const part = await api<Definitions>(`${base}/definitions${query({ ...filter, offset, limit: 500 })}`);
      rows.push(...part.rows);
      if (rows.length >= part.total || !part.rows.length) break;
    }
    save(`${repo.name.replaceAll("/", "-")}-definitions.csv`, csv([["definition", "kind", "used by", "uses", "lines", "file", "line"], ...rows.map((r) => [r.qualname, r.kind, r.used_by, r.uses, r.end_line - r.start_line + 1, r.path, r.name_line])]), "text/csv");
  };
  return (
    <div className="functions">
      <Head
        title="Functions"
        actions={
          <button type="button" onClick={() => exportAll().catch((e) => say(e.message))}>
            Export CSV
          </button>
        }
      >
        Every definition in the repository. “Used by” counts the places that refer to it, without guesses.
      </Head>
      <div className="fields">
        <label className="field grow">
          Name or path contains
          <input type="search" value={text} spellCheck={false} onChange={(e) => setText(e.target.value)} />
        </label>
        <label className="field">
          Kind
          <select value={kind ?? ""} onChange={(e) => set({ kind: e.target.value || null })}>
            <option value="">All kinds</option>
            {KINDS.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={bare} onChange={(e) => set({ bare: e.target.checked ? "1" : null })} />
          Public without a comment
        </label>
        <label className="check">
          <input type="checkbox" checked={tests} onChange={(e) => set({ tests: e.target.checked ? "true" : null })} />
          Test code too
        </label>
        <label className="field">
          Saved views
          <select
            value={known?.query ?? ""}
            onChange={(e) => {
              const v = e.target.value;
              if (v === "save") {
                const name = [kind ? `${kind}s` : "all", q && `“${q}”`, bare && "without a comment", tests && "with tests", sort !== "used_by" && `by ${sort}`].filter(Boolean).join(", ");
                put("lists", [...peek("lists"), { name, query: now }]);
                say(`Saved as ${name}.`, { name: "Undo", run: () => put("lists", peek("lists").filter((l) => l.query !== now)) });
              } else if (v === "drop") {
                put("lists", peek("lists").filter((l) => l.query !== now));
                if (known) say(`${known.name} is removed.`, { name: "Undo", run: () => put("lists", [...peek("lists"), known]) });
              } else nav.replace({ view: "functions", ...Object.fromEntries(new URLSearchParams(v)) });
            }}
          >
            <option value="">{now ? "This view is not saved" : "Everything"}</option>
            {lists.map((l) => (
              <option key={l.query} value={l.query}>
                {l.name}
              </option>
            ))}
            {now && !known && <option value="save">Save this view</option>}
            {known && <option value="drop">Remove this view</option>}
          </select>
        </label>
      </div>
      {found.error ? (
        <Load from={found}>{() => null}</Load>
      ) : !last ? (
        <Load from={found}>{() => null}</Load>
      ) : last.total === 0 ? (
        <Empty title="Nothing fits">
          <p>Try fewer filters.</p>
          <button type="button" onClick={() => nav.replace({ view: "functions" })}>
            Clear the filters
          </button>
        </Empty>
      ) : (
        <>
          <div className="table-wrap" tabIndex={0} role="group" aria-label="Definitions" aria-busy={found.loading}>
            <table>
              <thead>
                <tr>
                  {COLUMNS.map(([key, name, cls]) => (
                    <th key={key} scope="col" className={cls} aria-sort={sort === key ? (key === "name" || key === "path" ? "ascending" : "descending") : undefined}>
                      <button type="button" onClick={() => set({ sort: key === "used_by" ? null : key })}>
                        {name}
                        {sort === key && <span aria-hidden="true">{key === "name" || key === "path" ? "↑" : "↓"}</span>}
                      </button>
                    </th>
                  ))}
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {last.rows.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <Kind kind={s.kind} short /> <SymbolLink symbol={s} />
                    </td>
                    <td className="right">{s.used_by.toLocaleString("en")}</td>
                    <td className="right wide">{s.uses.toLocaleString("en")}</td>
                    <td className="right wide">{(s.end_line - s.start_line + 1).toLocaleString("en")}</td>
                    <td>
                      <FileLink path={s.path} line={s.name_line} />
                    </td>
                    <td className="right">
                      <Actions path={s.path} line={s.name_line} name={s.qualname} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <nav className="pages" aria-label="Pages">
            <span className="hint" role="status">
              {last.offset + 1} to {last.offset + last.rows.length} of {plural(last.total, "definition")}
            </span>
            <button type="button" disabled={page === 0} onClick={() => nav.replace(nav.here({ page: page === 1 ? null : page }))}>
              Previous
            </button>
            <button type="button" disabled={(page + 1) * PAGE >= last.total} onClick={() => nav.replace(nav.here({ page: page + 2 }))}>
              Next
            </button>
          </nav>
        </>
      )}
    </div>
  );
}
