"use client";

import { useMemo } from "react";
import { useApi } from "@/lib/api";
import { To } from "@/lib/nav";
import type { SymbolGraph } from "@/lib/types";
import { Chart, type ChartEdge, type ChartNode } from "./Chart";
import { Load } from "./ui";

const RANK = { exact: 2, import: 1, name: 0 };

/** Callers on the left, the subject in the middle, what it uses on the right. */
export function Neighbourhood({ path, label, narrow }: { path: string; label: string; narrow?: boolean }) {
  const graph = useApi<SymbolGraph>(path);
  return <Load from={graph}>{(data) => <Drawing data={data} label={label} narrow={narrow} />}</Load>;
}

const ROW = 44;

/** The same, for a side panel: whoever uses the subject above it, what it uses below, joined along the left edge. */
function Spine({ nodes, edges, label }: { nodes: ChartNode[]; edges: ChartEdge[]; label: string }) {
  const at = nodes.findIndex((n) => n.tone === "center");
  const center = nodes[at]!;
  const known = new Map(nodes.map((n) => [n.id, n]));
  const above = edges.filter((e) => e.dst === center.id && e.src !== center.id);
  const below = edges.filter((e) => e.src === center.id && e.dst !== center.id);
  const y = (row: number) => row * ROW + ROW / 2;
  const middle = y(above.length);
  const line = (e: ChartEdge, row: number, up: boolean) => {
    const from = y(row);
    const turn = up ? 8 : -8;
    const d = `M30 ${from} H18 Q10 ${from} 10 ${from + turn} V${middle - turn} Q10 ${middle} 18 ${middle} H30`;
    return (
      <g key={`${up}${e.src}-${e.dst}`} className={`spine-line ${e.style}`}>
        <path d={d} />
        <path className="tip" d={up ? `M24 ${middle - 5} L31 ${middle} L24 ${middle + 5}` : `M24 ${from - 5} L31 ${from} L24 ${from + 5}`} />
      </g>
    );
  };
  const row = (n: ChartNode, e?: ChartEdge) => (
    <li key={n.id} data-center={e ? undefined : true}>
      <To place={n.place} title={e ? `${n.title}. ${e.title}` : n.title}>
        <b className="mono">{n.label}</b>
        <span>{n.detail}</span>
      </To>
    </li>
  );
  return (
    <div className="spine" role="group" aria-label={label}>
      <svg width="34" height={(above.length + below.length + 1) * ROW} aria-hidden="true">
        {above.map((e, i) => line(e, i, true))}
        {below.map((e, i) => line(e, above.length + 1 + i, false))}
      </svg>
      <ol>
        {above.map((e) => row(known.get(e.src)!, e))}
        {row(center)}
        {below.map((e) => row(known.get(e.dst)!, e))}
      </ol>
    </div>
  );
}

function Drawing({ data, label, narrow }: { data: SymbolGraph; label: string; narrow?: boolean }) {
  const nodes = useMemo<ChartNode[]>(
    () =>
      data.nodes.map((n) => ({
        id: String(n.id),
        label: n.label,
        detail: n.kind === "file" ? n.path.split("/").slice(0, -1).join("/").slice(-30) || "top level" : (n.path.split("/").pop() ?? ""),
        title: `${n.kind} ${n.label}, ${n.path}:${n.line}`,
        place: n.kind === "file" ? { view: "files", path: n.path, tab: "graph" } : { view: "symbol", path: n.path, line: n.line },
        tone: n.id === data.center ? "center" : n.is_test ? "test" : "plain",
      })),
    [data],
  );
  const edges = useMemo<ChartEdge[]>(() => {
    const best = new Map<string, ChartEdge>();
    for (const e of data.edges) {
      const key = `${e.src}-${e.dst}`;
      const old = best.get(key);
      if (old && RANK[old.style as "exact"] >= RANK[e.confidence]) continue;
      best.set(key, { src: String(e.src), dst: String(e.dst), style: e.confidence, title: `${e.kind} (${e.confidence}, ${e.rule})` });
    }
    return [...best.values()];
  }, [data]);
  if (!edges.length) return <p className="hint">Nothing in the repository is known to refer to this, and it refers to nothing here.</p>;
  return (
    <>
      {narrow ? <Spine nodes={nodes} edges={edges} label={label} /> : <Chart nodes={nodes} edges={edges} label={label} />}
      {data.truncated && <p className="hint">Only the first {data.nodes.length} neighbours are drawn.</p>}
    </>
  );
}
