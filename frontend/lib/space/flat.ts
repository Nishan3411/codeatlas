import { heat, type Sky } from "../galaxy";
import type { GalaxyData } from "../types";
import type { Look, SkyStage } from "./sky";

const HOME = { yaw: -0.5, pitch: 0.62, zoom: 1, x: 0, y: 0 };

/** The same picture without WebGL: drawn on a plain canvas, only when something changes. */
export function flatStage(cv: HTMLCanvasElement, data: GalaxyData, sky: Sky, first: Look): SkyStage {
  let state = first;
  const view = { ...HOME };
  let spots: { x: number; y: number; r: number; i: number }[] = [];
  const near = data.files.map(() => new Map<number, "in" | "out">());
  const needed = data.files.map(() => 0);
  for (const [a, b] of data.links) {
    needed[b]!++;
    near[a]!.set(b, "out");
    if (!near[b]!.has(a)) near[b]!.set(a, "in");
  }
  const most = Math.max(...needed);
  const draw = () => {
    const [w, h] = [cv.clientWidth, cv.clientHeight];
    if (!w) return;
    const { colours, tests, over: focus, group } = state;
    const chosen = new Set(state.chosen);
    const ratio = Math.min(devicePixelRatio, 2);
    if (cv.width !== Math.round(w * ratio)) cv.width = Math.round(w * ratio);
    if (cv.height !== Math.round(h * ratio)) cv.height = Math.round(h * ratio);
    const g = cv.getContext("2d")!;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, w, h);
    const [sy, cy, sp, cp] = [Math.sin(view.yaw), Math.cos(view.yaw), Math.sin(view.pitch), Math.cos(view.pitch)];
    const shown = data.files.map((f) => tests || !f.is_test);
    // Fill the picture with what is shown. Without the tests, half of it would stay empty.
    const seen = sky.clusters.filter((c) => c.files.some((f) => shown[f]));
    const flat = seen.map((c) => ({ x: c.x * cy - c.z * sy, z: c.x * sy + c.z * cy, r: c.radius }));
    const [left, right] = [Math.min(...flat.map((c) => c.x - c.r)), Math.max(...flat.map((c) => c.x + c.r))];
    const [far, front] = [Math.min(...flat.map((c) => c.z - c.r)), Math.max(...flat.map((c) => c.z + c.r))];
    const scale = Math.min((w - 90) / (right - left), (h - 70) / ((front - far) * Math.max(0.5, sp)));
    const [mx, mz] = [(left + right) / 2, (far + front) / 2];
    const project = (p: { x: number; y: number; z: number }) => {
      const x = p.x * cy - p.z * sy - mx;
      const z = p.x * sy + p.z * cy - mz;
      const depth = z * cp - p.y * sp;
      const k = (scale * view.zoom) / (1 + depth / (sky.radius * 5));
      return { x: w / 2 + view.x + x * k, y: h / 2 + view.y + (z * sp - p.y * cp) * k, k, z: depth };
    };
    const at = sky.stars.map(project);
    const lit = (i: number) => (focus !== null ? i === focus || near[focus]!.has(i) : group !== null ? sky.stars[i]!.group === group : chosen.size ? chosen.has(i) : true);
    const link = (a: number, b: number, colour: string, alpha: number, width: number) => {
      const [p, q] = [at[a]!, at[b]!];
      g.globalAlpha = alpha;
      g.strokeStyle = colour;
      g.lineWidth = width;
      g.beginPath();
      g.moveTo(p.x, p.y);
      g.quadraticCurveTo((p.x + q.x) / 2 + (q.y - p.y) * 0.12, (p.y + q.y) / 2 - (q.x - p.x) * 0.12, q.x, q.y);
      g.stroke();
    };
    const faint = Math.min(0.32, 40 / Math.sqrt(data.links.length + 1) / 8);
    if (focus === null)
      for (const [a, b] of data.links)
        if (shown[a] && shown[b] && (group === null || sky.stars[a]!.group === group || sky.stars[b]!.group === group)) link(a, b, colours["line-strong"], group === null ? faint : faint * 2.2, 0.7);
    if (focus !== null) for (const [i, way] of near[focus]!) if (shown[i]) link(focus, i, way === "out" ? colours.blue : colours.gold, 0.75, 1.1);
    state.chosen.slice(1).forEach((to, i) => link(state.chosen[i]!, to, colours.gold, 0.9, 1.6));
    const order = [...at.keys()].filter((i) => shown[i]).sort((a, b) => at[b]!.z - at[a]!.z);
    spots = [];
    for (const i of order) {
      const p = at[i]!;
      const r = Math.max(1.3, sky.stars[i]!.size * p.k);
      g.globalAlpha = lit(i) ? 1 : 0.18;
      g.fillStyle = heat(needed[i]!, most, colours.dark ? "dark" : "light");
      g.beginPath();
      g.arc(p.x, p.y, r, 0, 7);
      g.fill();
      if (i === focus || chosen.has(i) || i === state.visit) {
        g.globalAlpha = 1;
        g.strokeStyle = colours.gold;
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(p.x, p.y, r + (i === state.visit ? 8 : 4), 0, 7);
        g.stroke();
      }
      spots.push({ x: p.x, y: p.y, r, i });
    }
    // Names of the folders, the large ones first, where there is room for them.
    g.globalAlpha = 1;
    const font = getComputedStyle(cv).fontFamily;
    g.font = `500 12px ${font}`;
    g.textAlign = "center";
    const taken: [number, number, number][] = [];
    const names = sky.clusters.map((c, i) => ({ c, i, p: project({ x: c.x, y: c.y, z: c.z }) })).sort((a, b) => b.c.files.length - a.c.files.length);
    for (const { c, i, p } of names) {
      if (!c.files.some((f) => shown[f]) || (focus !== null && sky.stars[focus]!.group !== i) || (chosen.size && !c.files.some((f) => chosen.has(f)))) continue;
      const wide = g.measureText(c.name).width / 2 + 6;
      const x = Math.max(wide, Math.min(w - wide, p.x));
      const y = p.y + c.radius * p.k * Math.max(0.35, sp) + 14;
      if (y > h - 4 || y < 14 || taken.some(([tx, ty, tw]) => Math.abs(tx - x) < tw + wide && Math.abs(ty - y) < 16)) continue;
      taken.push([x, y, wide]);
      g.lineWidth = 4;
      g.lineJoin = "round";
      g.strokeStyle = colours.sky;
      g.strokeText(c.name, x, y);
      g.fillStyle = group === i ? colours.ink : colours["ink-2"];
      g.fillText(c.name, x, y);
    }
    if (focus !== null) {
      const p = at[focus]!;
      const name = data.files[focus]!.path.split("/").pop()!;
      g.font = `500 13px ${font}`;
      const wide = g.measureText(name).width / 2 + 8;
      const x = Math.max(wide, Math.min(w - wide, p.x));
      const y = p.y > 40 ? p.y - 16 : p.y + 28;
      g.fillStyle = colours.raised;
      g.fillRect(x - wide, y - 15, wide * 2, 21);
      g.fillStyle = colours.ink;
      g.fillText(name, x, y);
    }
  };
  const size = new ResizeObserver(draw);
  size.observe(cv);
  return {
    look(next) {
      state = next;
      draw();
    },
    turn(dx, dy, pan) {
      if (pan) {
        view.x += dx;
        view.y += dy;
      } else {
        view.yaw -= dx * 0.006;
        view.pitch = Math.max(0.12, Math.min(1.5, view.pitch + dy * 0.005));
      }
      draw();
    },
    zoom(by) {
      view.zoom = Math.max(0.6, Math.min(9, view.zoom * by));
      draw();
    },
    reset() {
      Object.assign(view, HOME);
      draw();
    },
    hit(x, y) {
      let best: { i: number; d: number } | null = null;
      for (const s of spots) {
        const d = Math.hypot(s.x - x, s.y - y) - s.r;
        if (d < 9 && (!best || d < best.d)) best = { i: s.i, d };
      }
      return best?.i ?? null;
    },
    dispose: () => size.disconnect(),
  };
}
