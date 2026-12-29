"use client";

import { useMemo } from "react";
import { Chart, type ChartEdge, type ChartNode } from "@/components/Chart";
import type { ViewProps } from "@/components/Shell";
import { CopyButton, Empty, Load, plural } from "@/components/ui";
import { query, useApi } from "@/lib/api";
import { To, useNav } from "@/lib/nav";
import type { Architecture } from "@/lib/types";

export function MapView({ base, repo }: ViewProps) {
  const nav = useNav();
  const prefix = nav.get("prefix") ?? "";
  const tests = nav.get("tests") === "true";
  const graph = useApi<Architecture>(`${base}/architecture${query({ prefix, tests })}`);
  const parts = prefix ? prefix.split("/") : [];
  return (
    <div className="map">
      <div className="map-head">
        <nav aria-label="Folder" className="crumbs">
          <To place={{ view: "map", tests: tests ? "true" : null }} aria-current={prefix ? undefined : "page"}>
            {repo.name}
          </To>
          {parts.map((part, i) => {
            const at = parts.slice(0, i + 1).join("/");
            return (
              <To key={at} place={{ view: "map", prefix: at, tests: tests ? "true" : null }} aria-current={at === prefix ? "page" : undefined}>
                {part}
              </To>
            );
          })}
        </nav>
        <label className="check">
          <input type="checkbox" checked={tests} onChange={(e) => nav.replace({ view: "map", prefix, tests: e.target.checked ? "true" : null })} />
          Include test code
        </label>
      </div>
      <Load from={graph} label="Drawing the map">
        {(data) => (data.nodes.length ? <Sheet data={data} tests={tests} /> : <Empty title="No source files here" />)}
      </Load>
    </div>
  );
}

function Sheet({ data, tests }: { data: Architecture; tests: boolean }) {
  const back = data.edges.filter((e) => e.back).length;
  // Beyond this many courses the drawing stops being readable. The table below has all of them.
  const drawn = useMemo(() => data.edges.slice(0, 32), [data]);
  const nodes = useMemo<ChartNode[]>(
    () =>
      data.nodes.map((n) => {
        const inside = n.id !== data.prefix && n.id !== "(root)";
        return {
          id: n.id,
          label: n.label,
          detail: n.is_file ? plural(n.lines, "line") : `${plural(n.files, "file")}, ${plural(n.lines, "line")}`,
          title: `${n.id}: ${plural(n.symbols, "symbol")}`,
          place: n.is_file
            ? { view: "files", path: n.id }
            : inside
              ? { view: "map", prefix: n.id, tests: tests ? "true" : null }
              : { view: "files", filter: data.prefix ? `${data.prefix}/` : null },
        };
      }),
    [data, tests],
  );
  const edges = useMemo<ChartEdge[]>(
    () =>
      drawn.map((e) => ({
        src: e.src,
        dst: e.dst,
        weight: e.weight,
        label: String(e.weight),
        style: e.back ? "cycle" : "exact",
        title: `${e.src} refers to ${e.dst} in ${plural(e.weight, "place")}${e.back ? ", which closes a cycle" : ""}`,
      })),
    [drawn],
  );
  return (
    <>
      <Chart nodes={nodes} edges={edges} label="Dependency map. The table below lists the same dependencies." />
      <div className="map-notes">
        <p>
          An arrow points from the code that refers to the code it needs, with the number of references beside it.{" "}
          {back > 0 && (
            <>
              <span className="cycle-key" /> Magenta runs against the main direction and closes a dependency cycle ({back} of {data.edges.length}).
            </>
          )}
          {data.edges.length > drawn.length && ` The ${drawn.length} strongest of ${data.edges.length} are drawn.`}
          {data.prefix && ` From outside this folder: ${plural(data.outside.incoming, "reference")} in, ${data.outside.outgoing.toLocaleString("en")} out.`}
        </p>
        <CopyButton text={data.mermaid} label="Copy as Mermaid" />
      </div>
      {data.edges.length > 0 && (
        <details>
          <summary>All {data.edges.length} dependencies as a table</summary>
          <div className="table-wrap" tabIndex={0} role="group" aria-label="Dependencies">
            <table>
              <thead>
                <tr>
                  <th scope="col">From</th>
                  <th scope="col">Needs</th>
                  <th scope="col" className="right">
                    References
                  </th>
                  <th scope="col">Cycle</th>
                </tr>
              </thead>
              <tbody>
                {data.edges.map((e) => (
                  <tr key={`${e.src}-${e.dst}`}>
                    <td className="mono">{e.src}</td>
                    <td className="mono">{e.dst}</td>
                    <td className="right">{e.weight.toLocaleString("en")}</td>
                    <td>{e.back ? "closes one" : e.cyclic ? "part of one" : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </>
  );
}
