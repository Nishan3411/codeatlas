"use client";

import { useMemo } from "react";
import { useApi } from "@/lib/api";
import type { SymbolGraph } from "@/lib/types";
import { Chart, type ChartEdge, type ChartNode } from "./Chart";
import { Load } from "./ui";

const RANK = { exact: 2, import: 1, name: 0 };

/** Callers on the left, the subject in the middle, what it uses on the right. */
export function Neighbourhood({ path, label }: { path: string; label: string }) {
  const graph = useApi<SymbolGraph>(path);
  return <Load from={graph}>{(data) => <Drawing data={data} label={label} />}</Load>;
}

function Drawing({ data, label }: { data: SymbolGraph; label: string }) {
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
      <Chart nodes={nodes} edges={edges} label={label} />
      {data.truncated && <p className="hint">Only the first {data.nodes.length} neighbours are drawn.</p>}
    </>
  );
}
