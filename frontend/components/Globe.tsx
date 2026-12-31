"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { useColours } from "@/lib/colour";
import { heat, placeSky } from "@/lib/galaxy";
import { calm } from "@/lib/space/able";
import type { GalaxyData } from "@/lib/types";

/** A repository seen from far away: its own galaxy, small. It turns while the pointer is on its row. */
export function Globe({ id, at }: { id: string; at: number | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const colours = useColours();
  const [data, setData] = useState<GalaxyData | null>(null);
  useEffect(() => {
    if (!at) return;
    const abort = new AbortController();
    // The picture is an extra. Without it the row says the same.
    api<GalaxyData>(`/api/repos/${id}/galaxy`, { signal: abort.signal }).then(setData, () => {});
    return () => abort.abort();
  }, [id, at]);
  useEffect(() => {
    const cv = canvas.current!;
    if (!data?.files.length || !colours) return;
    const sky = placeSky(data.files, data.links);
    const needed = data.files.map(() => 0);
    for (const [, b] of data.links) needed[b]!++;
    const most = Math.max(...needed);
    // A few hundred points are enough at this size: the ones that matter most.
    const show = [...data.files.keys()].sort((a, b) => needed[b]! - needed[a]!).slice(0, 700);
    const hue = show.map((i) => heat(needed[i]!, most, colours.dark ? "dark" : "light"));
    const g = cv.getContext("2d")!;
    const ratio = Math.min(devicePixelRatio, 2);
    const [w, h] = [cv.clientWidth, cv.clientHeight];
    cv.width = w * ratio;
    cv.height = h * ratio;
    let [turn, speed, goal, frame, last] = [-0.5, 0, 0, 0, 0];
    const draw = () => {
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      g.clearRect(0, 0, w, h);
      const [s, c] = [Math.sin(turn), Math.cos(turn)];
      show.forEach((i, k) => {
        const p = sky.stars[i]!;
        const [x, z] = [p.x * c - p.z * s, p.x * s + p.z * c];
        const near = 1 / (1.5 - (z / sky.radius) * 0.42);
        g.globalAlpha = Math.min(1, 0.35 + near * 0.75);
        g.fillStyle = hue[k]!;
        const size = Math.max(0.95, (p.size / sky.radius) * w * 1.1) * near;
        g.beginPath();
        g.arc(w / 2 + (x / sky.radius) * w * 0.62 * near, h / 2 + ((z * 0.5 - p.y - Math.sqrt(needed[i]! / most) * sky.radius * 0.3) / sky.radius) * w * 0.5 * near + 5, size, 0, 7);
        g.fill();
      });
    };
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      speed += (goal - speed) * Math.min(1, dt * 4);
      turn += speed * dt;
      draw();
      frame = goal || speed > 0.01 ? requestAnimationFrame(tick) : 0;
    };
    const set = (to: number) => () => {
      goal = to;
      if (frame || calm()) return;
      last = performance.now();
      frame = requestAnimationFrame(tick);
    };
    const [start, stop] = [set(1.1), set(0)];
    const row = cv.parentElement!;
    row.addEventListener("pointerenter", start);
    row.addEventListener("pointerleave", stop);
    row.addEventListener("focusin", start);
    row.addEventListener("focusout", stop);
    draw();
    cv.dataset.on = "";
    return () => {
      cancelAnimationFrame(frame);
      row.removeEventListener("pointerenter", start);
      row.removeEventListener("pointerleave", stop);
      row.removeEventListener("focusin", start);
      row.removeEventListener("focusout", stop);
    };
  }, [data, colours]);
  return <canvas className="globe" ref={canvas} aria-hidden="true" />;
}
