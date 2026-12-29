import dagre from "@dagrejs/dagre";

const MARGIN = 20;

export interface Box {
  id: string;
  width: number;
  height: number;
}
export interface Placed {
  x: number;
  y: number;
}
export interface Course {
  src: string;
  dst: string;
  points: { x: number; y: number }[];
}

/** Layered layout, left to right, so that dependencies always read in one direction. */
export function layout(boxes: Box[], edges: { src: string; dst: string; back?: boolean }[]) {
  const graph = new dagre.graphlib.Graph({ multigraph: true });
  graph.setGraph({ rankdir: "LR", nodesep: 26, ranksep: 64, edgesep: 14 });
  graph.setDefaultEdgeLabel(() => ({}));
  for (const box of boxes) graph.setNode(box.id, { width: box.width, height: box.height });
  // A reference that closes a cycle is laid out in reverse, so it cannot bend the main direction of the drawing.
  const turned = new Set<string>();
  for (const edge of edges) {
    if (edge.src === edge.dst) continue;
    const [from, to] = edge.back ? [edge.dst, edge.src] : [edge.src, edge.dst];
    const name = `${edge.src}\0${edge.dst}`;
    if (edge.back) turned.add(name);
    graph.setEdge(from, to, {}, name);
  }
  dagre.layout(graph);
  const nodes = new Map<string, Placed>();
  for (const box of boxes) {
    const { x, y } = graph.node(box.id);
    nodes.set(box.id, { x, y });
  }
  const courses: Course[] = graph.edges().map((e) => {
    const points = [...(graph.edge(e).points ?? [])];
    return turned.has(e.name!) ? { src: e.w, dst: e.v, points: points.reverse() } : { src: e.v, dst: e.w, points };
  });
  // Edges may swing outside the area that dagre reports, so measure what was really placed.
  const xs = [...boxes.flatMap((b) => [nodes.get(b.id)!.x - b.width / 2, nodes.get(b.id)!.x + b.width / 2])];
  const ys = [...boxes.flatMap((b) => [nodes.get(b.id)!.y - b.height / 2, nodes.get(b.id)!.y + b.height / 2])];
  for (const c of courses) for (const p of c.points) (xs.push(p.x), ys.push(p.y));
  const [left, top] = [Math.min(...xs) - MARGIN, Math.min(...ys) - MARGIN];
  return { nodes, courses, left, top, width: Math.max(...xs) + MARGIN - left, height: Math.max(...ys) + MARGIN - top };
}

/** A smooth path through the points that dagre returns. */
export function curve(points: { x: number; y: number }[]): string {
  const [first, ...rest] = points;
  if (!first || !rest.length) return "";
  let d = `M${first.x},${first.y}`;
  for (let i = 0; i < rest.length - 1; i++) {
    const a = rest[i]!;
    const b = rest[i + 1]!;
    d += ` Q${a.x},${a.y} ${(a.x + b.x) / 2},${(a.y + b.y) / 2}`;
  }
  const last = rest[rest.length - 1]!;
  return `${d} L${last.x},${last.y}`;
}
