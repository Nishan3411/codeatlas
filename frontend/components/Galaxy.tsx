"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useColours } from "@/lib/colour";
import { heat, placeSky } from "@/lib/galaxy";
import { To, useNav } from "@/lib/nav";
import type { GalaxyData } from "@/lib/types";
import { plural } from "./ui";

interface View {
  yaw: number;
  pitch: number;
  zoom: number;
  x: number;
  y: number;
}
const HOME: View = { yaw: -0.5, pitch: 0.62, zoom: 1, x: 0, y: 0 };

/** Every file as a star, drawn on a plain canvas. Drag to turn it, point at a file to see what it is tied to. */
export function Galaxy({ data, tests = true, compact, marked, onPick }: { data: GalaxyData; tests?: boolean; compact?: boolean; marked?: string[]; onPick?: (path: string) => void }) {
  const nav = useNav();
  const canvas = useRef<HTMLCanvasElement>(null);
  const colours = useColours();
  const sky = useMemo(() => placeSky(data.files, data.links), [data]);
  const near = useMemo(() => {
    const out = data.files.map(() => new Map<number, "in" | "out">());
    for (const [a, b] of data.links) {
      out[a]!.set(b, "out");
      if (!out[b]!.has(a)) out[b]!.set(a, "in");
    }
    return out;
  }, [data]);
  const needed = useMemo(() => {
    const out = data.files.map(() => 0);
    for (const [, b] of data.links) out[b]!++;
    return out;
  }, [data]);
  const view = useRef<View>({ ...HOME });
  const spots = useRef<{ x: number; y: number; r: number; i: number; z: number }[]>([]);
  const [size, setSize] = useState<[number, number]>([0, 0]);
  const [over, setOver] = useState<number | null>(null);
  const [group, setGroup] = useState<number | null>(null);
  const [round, redraw] = useState(0);
  const chosen = useMemo(() => new Set(marked), [marked]);

  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setSize([e!.contentRect.width, e!.contentRect.height]));
    watch.observe(canvas.current!);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    const cv = canvas.current!;
    const [w, h] = size;
    if (!w || !colours) return;
    const ratio = Math.min(devicePixelRatio, 2);
    if (cv.width !== Math.round(w * ratio)) cv.width = Math.round(w * ratio);
    if (cv.height !== Math.round(h * ratio)) cv.height = Math.round(h * ratio);
    const g = cv.getContext("2d")!;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, w, h);
    const v = view.current;
    const [sy, cy, sp, cp] = [Math.sin(v.yaw), Math.cos(v.yaw), Math.sin(v.pitch), Math.cos(v.pitch)];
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
      const k = (scale * v.zoom) / (1 + depth / (sky.radius * 5));
      return { x: w / 2 + v.x + x * k, y: h / 2 + v.y + (z * sp - p.y * cp) * k, k, z: depth };
    };
    const at = sky.stars.map(project);
    const focus = over ?? null;
    const lit = (i: number) => (focus !== null ? i === focus || near[focus]!.has(i) : group !== null ? sky.stars[i]!.group === group : chosen.size ? chosen.has(data.files[i]!.path) : true);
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
    for (const [a, b] of data.links) if (shown[a] && shown[b] && (focus === null ? group === null || sky.stars[a]!.group === group || sky.stars[b]!.group === group : false)) link(a, b, colours["line-strong"], group === null ? faint : faint * 2.2, 0.7);
    if (focus !== null) for (const [i, way] of near[focus]!) if (shown[i]) link(focus, i, way === "out" ? colours.blue : colours.gold, 0.75, 1.1);
    const most = Math.max(...needed);
    const order = [...at.keys()].filter((i) => shown[i]).sort((a, b) => at[b]!.z - at[a]!.z);
    spots.current = [];
    for (const i of order) {
      const p = at[i]!;
      const r = Math.max(1.3, sky.stars[i]!.size * p.k);
      g.globalAlpha = lit(i) ? 1 : 0.18;
      g.fillStyle = heat(needed[i]!, most, colours.dark ? "dark" : "light");
      if (colours.dark && lit(i) && r > 2.2) {
        g.globalAlpha = 0.16;
        g.beginPath();
        g.arc(p.x, p.y, r * 2.4, 0, 7);
        g.fill();
        g.globalAlpha = 1;
      }
      g.beginPath();
      g.arc(p.x, p.y, r, 0, 7);
      g.fill();
      if (i === focus || chosen.has(data.files[i]!.path)) {
        g.globalAlpha = 1;
        g.strokeStyle = colours.gold;
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(p.x, p.y, r + 4, 0, 7);
        g.stroke();
      }
      spots.current.push({ x: p.x, y: p.y, r, i, z: p.z });
    }
    // Names of the folders, the large ones first, where there is room for them.
    g.globalAlpha = 1;
    g.font = `500 12px ${getComputedStyle(cv).fontFamily}`;
    g.textAlign = "center";
    const taken: [number, number, number][] = [];
    const names = sky.clusters.map((c, i) => ({ c, i, p: project({ x: c.x, y: c.y, z: c.z }) })).sort((a, b) => b.c.files.length - a.c.files.length);
    for (const { c, i, p } of names) {
      if (!c.files.some((f) => shown[f]) || (focus !== null && sky.stars[focus]!.group !== i) || (chosen.size && !c.files.some((f) => chosen.has(data.files[f]!.path)))) continue;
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
      g.font = `500 13px ${getComputedStyle(cv).fontFamily}`;
      const wide = g.measureText(name).width / 2 + 8;
      const x = Math.max(wide, Math.min(w - wide, p.x));
      const y = p.y > 40 ? p.y - 16 : p.y + 28;
      g.fillStyle = colours.raised;
      g.fillRect(x - wide, y - 15, wide * 2, 21);
      g.fillStyle = colours.ink;
      g.fillText(name, x, y);
    }
  }, [colours, size, data, sky, near, needed, tests, over, group, chosen, round]);

  // The wheel zooms only with Ctrl or a pinch, so that the page can still be scrolled over the picture.
  useEffect(() => {
    const cv = canvas.current!;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoom(Math.exp(-e.deltaY * 0.01));
    };
    cv.addEventListener("wheel", wheel, { passive: false });
    return () => cv.removeEventListener("wheel", wheel);
  }, []);
  const zoom = (by: number) => {
    view.current.zoom = Math.max(0.6, Math.min(9, view.current.zoom * by));
    redraw((n) => n + 1);
  };
  const hit = (e: { clientX: number; clientY: number }) => {
    const box = canvas.current!.getBoundingClientRect();
    const [x, y] = [e.clientX - box.left, e.clientY - box.top];
    let best: { i: number; d: number } | null = null;
    for (const s of spots.current) {
      const d = Math.hypot(s.x - x, s.y - y) - s.r;
      if (d < 9 && (!best || d < best.d)) best = { i: s.i, d };
    }
    return best?.i ?? null;
  };
  const open = (path: string) => nav.go({ view: "files", path });
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const file = over === null ? null : data.files[over]!;
  return (
    <figure className="galaxy" data-compact={compact || undefined}>
      <canvas
        ref={canvas}
        role="img"
        aria-label={`Every file as a dot, grouped by folder: ${plural(data.files.length, "file")} and ${plural(data.links.length, "link")} between them. The list of folders is beside it.`}
        style={{ cursor: over !== null ? "pointer" : "grab" }}
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, y: e.clientY, moved: false };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) {
            if (e.pointerType === "mouse") setOver(hit(e));
            return;
          }
          const [dx, dy] = [e.clientX - d.x, e.clientY - d.y];
          if (!d.moved && Math.hypot(dx, dy) < 5) return;
          d.moved = true;
          d.x = e.clientX;
          d.y = e.clientY;
          const v = view.current;
          if (e.shiftKey) {
            v.x += dx;
            v.y += dy;
          } else {
            v.yaw -= dx * 0.006;
            if (e.pointerType === "mouse") v.pitch = Math.max(0.12, Math.min(1.5, v.pitch + dy * 0.005));
          }
          redraw((n) => n + 1);
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = null;
          if (!d || d.moved) return;
          const i = hit(e);
          // A finger has no hover, so the first tap shows the file and the second one opens it.
          if (e.pointerType !== "mouse" && i !== over) setOver(i);
          else if (i !== null) (onPick ?? open)(data.files[i]!.path);
        }}
        onPointerCancel={() => (drag.current = null)}
        onPointerLeave={(e) => e.pointerType === "mouse" && !drag.current && setOver(null)}
      />
      <div className="galaxy-tools">
        <button type="button" className="icon-button" aria-label="Zoom out" onClick={() => zoom(1 / 1.4)}>
          −
        </button>
        <button type="button" className="icon-button" aria-label="Zoom in" onClick={() => zoom(1.4)}>
          +
        </button>
        <button
          type="button"
          className="quiet"
          onClick={() => {
            view.current = { ...HOME };
            redraw((n) => n + 1);
          }}
        >
          Reset
        </button>
      </div>
      <figcaption>
        {file ? (
          <p className="mono">
            {file.path}: {plural(file.lines, "line")}, needs {[...near[over!]!.values()].filter((w) => w === "out").length}, needed by {needed[over!]}
          </p>
        ) : (
          <p>
            <span className="heat" aria-hidden="true" /> Colour: needed by few files, or by many. Size: lines of code.
          </p>
        )}
      </figcaption>
      {!compact && (
        <nav className="galaxy-list" aria-label="Folders in the picture">
          <ul>
            {sky.clusters
              .map((c, i) => ({ c, i }))
              .sort((a, b) => b.c.files.length - a.c.files.length)
              .map(({ c, i }) => (
                <li key={c.name}>
                  <button type="button" aria-pressed={group === i} onClick={() => setGroup(group === i ? null : i)}>
                    <span className="mono">{c.name}</span> <span className="count">{c.files.length}</span>
                  </button>
                  {group === i && (
                    <ul>
                      {[...c.files]
                        .sort((a, b) => sky.stars[b]!.weight - sky.stars[a]!.weight)
                        .slice(0, 12)
                        .map((f) => (
                          <li key={f} onPointerEnter={() => setOver(f)} onPointerLeave={() => setOver(null)}>
                            <To place={{ view: "files", path: data.files[f]!.path }} className="path-link" onFocus={() => setOver(f)} onBlur={() => setOver(null)}>
                              {data.files[f]!.path.split("/").pop()}
                            </To>
                          </li>
                        ))}
                      {c.name !== "(top level)" && (
                        <li>
                          <To place={{ view: "map", prefix: c.name }}>Open this folder as a map</To>
                        </li>
                      )}
                    </ul>
                  )}
                </li>
              ))}
          </ul>
        </nav>
      )}
    </figure>
  );
}
