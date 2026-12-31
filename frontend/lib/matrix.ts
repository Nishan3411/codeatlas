import { folders } from "./galaxy.ts";
import type { GalaxyData } from "./types";

export interface Matrix {
  names: string[];
  files: number[];
  /** cells[row][column]: references from the row to the column. */
  cells: number[][];
  /** References that point upwards in this order, so they close a cycle or break the layering. */
  against: number;
  total: number;
}

/**
 * Folders against folders, ordered so that as few references as possible point upwards. Then everything above the
 * diagonal reads "needs something further down", and the few cells below it are the ones worth a look.
 */
export function buildMatrix(data: GalaxyData, tests: boolean, target = 14): Matrix {
  const keep = data.files.map((f) => tests || !f.is_test);
  const chosen = data.files.map((_, i) => i).filter((i) => keep[i]);
  const groups = [...folders(chosen.map((i) => data.files[i]!.path), target)];
  const of = new Map<number, number>();
  groups.forEach(([, list], g) => list.forEach((k) => of.set(chosen[k]!, g)));
  const n = groups.length;
  const raw = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (const [a, b, count] of data.links) {
    const [ga, gb] = [of.get(a), of.get(b)];
    if (ga !== undefined && gb !== undefined) raw[ga]![gb]! += count;
  }
  const order = layer(raw);
  const cells = order.map((r) => order.map((c) => raw[r]![c]!));
  let [against, total] = [0, 0];
  cells.forEach((row, r) =>
    row.forEach((v, c) => {
      if (r !== c) total += v;
      if (c < r) against += v;
    }),
  );
  return { names: order.map((g) => groups[g]![0] || "(top level)"), files: order.map((g) => groups[g]![1].length), cells, against, total };
}

/** The heuristic of Eades, Lin and Smyth, as in architecture.py: take sinks and sources first, else the most one-sided. */
function layer(raw: number[][]): number[] {
  const left = new Set(raw.keys());
  const [head, tail]: [number[], number[]] = [[], []];
  while (left.size) {
    const flow = [...left].map((g) => {
      let [out, into] = [0, 0];
      for (const o of left) if (o !== g) ((out += raw[g]![o]!), (into += raw[o]![g]!));
      return { g, out, into };
    });
    const sink = flow.find((f) => f.out === 0);
    const source = flow.find((f) => f.into === 0);
    if (source) head.push(source.g);
    else if (sink) tail.push(sink.g);
    else head.push(flow.sort((a, b) => b.out - b.into - (a.out - a.into) || a.g - b.g)[0]!.g);
    left.delete(head.at(-1)!);
    left.delete(tail.at(-1)!);
  }
  return [...head, ...tail.reverse()];
}
