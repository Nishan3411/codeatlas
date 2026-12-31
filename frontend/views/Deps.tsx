"use client";

import { useMemo, useState } from "react";
import type { ViewProps } from "@/components/Shell";
import { Empty, Grow, Head, Load, plural, Segmented, Tabs } from "@/components/ui";
import { useApi } from "@/lib/api";
import { folders } from "@/lib/galaxy";
import { buildMatrix } from "@/lib/matrix";
import { FileLink, To, useNav } from "@/lib/nav";
import { csv, save } from "@/lib/store";
import type { GalaxyData, OutsidePackage } from "@/lib/types";

type Part = "inside" | "outside";

export function DepsView({ base }: ViewProps) {
  const nav = useNav();
  const part: Part = nav.get("part") === "outside" ? "outside" : "inside";
  const sky = useApi<GalaxyData>(part === "inside" ? `${base}/galaxy` : null);
  const packages = useApi<OutsidePackage[]>(part === "outside" ? `${base}/outside` : null);
  return (
    <div className="deps">
      <Head title="Dependencies" />
      <Tabs<Part>
        label="Which dependencies"
        value={part}
        onChange={(v) => nav.replace({ view: "deps", part: v === "outside" ? v : null })}
        tabs={[
          ["inside", "Between folders"],
          ["outside", "Packages from outside"],
        ]}
      >
        {part === "inside" ? <Load from={sky}>{(data) => <Inside data={data} />}</Load> : <Load from={packages}>{(data) => <Outside data={data} />}</Load>}
      </Tabs>
    </div>
  );
}

function Inside({ data }: { data: GalaxyData }) {
  const nav = useNav();
  const tests = nav.get("tests") === "true";
  const matrix = useMemo(() => buildMatrix(data, tests), [data, tests]);
  const [cell, setCell] = useState<[number, number] | null>(null);
  const most = Math.max(1, ...matrix.cells.flatMap((row, r) => row.filter((_, c) => c !== r)));
  const links = useMemo(() => {
    if (!cell) return [];
    // The same grouping as in the matrix, from the files that take part.
    const keep = data.files.map((_, i) => i).filter((i) => tests || !data.files[i]!.is_test);
    const of = new Map<number, string>();
    for (const [name, list] of folders(keep.map((i) => data.files[i]!.path))) for (const k of list) of.set(keep[k]!, name || "(top level)");
    const [from, to] = cell.map((i) => matrix.names[i]);
    return data.links.filter(([a, b]) => of.get(a) === from && of.get(b) === to).sort((a, b) => b[2] - a[2]);
  }, [cell, data, tests, matrix]);
  if (matrix.names.length < 2)
    return (
      <Empty title="Only one folder">
        <p>There is nothing to compare here.</p>
      </Empty>
    );
  return (
    <div className="matrix-page">
      <div className="matrix-side">
        <p>
          Read a row from left to right: this folder needs those. The order puts whoever needs others at the top, so the cells <b>below the diagonal</b> run against it.{" "}
          {matrix.total ? `That is ${matrix.against.toLocaleString("en")} of ${matrix.total.toLocaleString("en")} references (${matrix.against && matrix.against / matrix.total < 0.01 ? "under 1" : Math.round((matrix.against / matrix.total) * 100)}%).` : "Nothing refers to another folder."}
        </p>
        <label className="check">
          <input type="checkbox" checked={tests} onChange={(e) => (setCell(null), nav.replace(nav.here({ tests: e.target.checked ? "true" : null })))} />
          Include test code
        </label>
      </div>
      <div className="table-wrap" tabIndex={0} role="group" aria-label="References between folders">
        <table className="matrix">
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">Folder</span>
              </th>
              {matrix.names.map((name, i) => (
                <th key={name} scope="col" title={name}>
                  <span aria-hidden="true">{i + 1}</span>
                  <span className="sr-only">{name}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {matrix.cells.map((row, r) => (
              <tr key={matrix.names[r]}>
                <th scope="row">
                  <span aria-hidden="true">{r + 1}</span>
                  {matrix.names[r] === "(top level)" ? <span className="mono">(top level)</span> : <To place={{ view: "map", prefix: matrix.names[r], tests: tests ? "true" : null }}><bdi>{matrix.names[r]}</bdi></To>}
                </th>
                {row.map((v, c) =>
                  r === c ? (
                    <td key={c} className="self">
                      <span className="sr-only">itself</span>
                    </td>
                  ) : (
                    <td key={c} className={v ? (c < r ? "against" : "along") : undefined} style={v ? ({ "--heat": `${Math.round(18 + 62 * Math.sqrt(v / most))}%` } as React.CSSProperties) : undefined}>
                      {v > 0 && (
                        <button type="button" aria-pressed={cell?.[0] === r && cell[1] === c} aria-label={`${matrix.names[r]} needs ${matrix.names[c]}: ${plural(v, "reference")}`} onClick={() => setCell([r, c])}>
                          {v > 999 ? `${Math.round(v / 100) / 10}k` : v}
                        </button>
                      )}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <section className="matrix-links" aria-live="polite">
        {cell ? (
          <>
            <h2>
              <span className="mono">{matrix.names[cell[0]]}</span> needs <span className="mono">{matrix.names[cell[1]]}</span>
            </h2>
            {cell[1] < cell[0] && <p className="warn">Against the order. Without these references the folders could be layered more cleanly.</p>}
            <ul className="refs">
              <Grow
                key={cell.join()}
                items={links}
                first={12}
                render={([a, b, n]) => (
                  <li key={`${a}-${b}`}>
                    <FileLink path={data.files[a]!.path} /> <span className="relation">needs</span> <FileLink path={data.files[b]!.path} /> <span className="count">{plural(n, "reference")}</span>
                  </li>
                )}
              />
            </ul>
          </>
        ) : (
          <p className="hint">Choose a number to see the files behind it.</p>
        )}
      </section>
    </div>
  );
}

function Outside({ data }: { data: OutsidePackage[] }) {
  const nav = useNav();
  const origin = (nav.get("origin") ?? "package") as OutsidePackage["origin"];
  const open = nav.get("name");
  const list = data.filter((p) => p.origin === origin);
  const chosen = list.find((p) => p.name === open) ?? list[0];
  const most = Math.max(1, ...list.map((p) => p.files.length));
  return (
    <div className="outside">
      <div className="fields">
        <Segmented
          hide
          label="Kind of package"
          value={origin}
          onChange={(o) => nav.replace(nav.here({ origin: o, name: null }))}
          options={[
            { value: "package", label: "Packages" },
            { value: "standard", label: "Standard library" },
            { value: "unresolved", label: "Not found" },
          ]}
        />
        <button type="button" onClick={() => save("packages.csv", csv([["package", "origin", "files", "imports"], ...data.map((p) => [p.name, p.origin, p.files.length, p.imports])]), "text/csv")}>
          Export CSV
        </button>
      </div>
      {origin === "unresolved" && <p className="hint">Paths that point inside the repository but at no indexed file: pictures, styles, generated files, or a mistake.</p>}
      {!chosen ? (
        <Empty title="None" />
      ) : (
        <div className="outside-body">
          <ul className="bars" aria-label="Packages">
            <Grow
              key={origin}
              items={list}
              first={40}
              render={(p) => (
                <li key={p.name}>
                  <button type="button" aria-pressed={p === chosen} onClick={() => nav.replace(nav.here({ name: p.name }))}>
                    <span className="mono">{p.name}</span>
                    <i style={{ width: `${(p.files.length / most) * 100}%` }} aria-hidden="true" />
                    <span className="count">{plural(p.files.length, "file")}</span>
                  </button>
                </li>
              )}
            />
          </ul>
          <section aria-live="polite">
            <h2 className="mono">{chosen.name}</h2>
            <p className="hint">
              {plural(chosen.imports, "import")} in {plural(chosen.files.length, "file")}
              {chosen.files.some((f) => f.is_test) && `, ${chosen.files.filter((f) => f.is_test).length} of them tests`}
            </p>
            {chosen.modules.length > 1 && (
              <p className="modules">
                {chosen.modules.slice(0, 24).map((m) => (
                  <code key={m.name}>
                    {m.name} {m.imports}
                  </code>
                ))}
                {chosen.modules.length > 24 && <span className="hint">and {chosen.modules.length - 24} more</span>}
              </p>
            )}
            <ul className="refs">
              <Grow
                key={chosen.name}
                items={[...chosen.files].sort((a, b) => Number(a.is_test) - Number(b.is_test))}
                render={(f) => (
                  <li key={f.path}>
                    <FileLink path={f.path} />
                    {f.is_test && <span className="hint">test</span>}
                  </li>
                )}
              />
            </ul>
          </section>
        </div>
      )}
    </div>
  );
}
