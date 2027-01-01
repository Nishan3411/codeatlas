"use client";

import { type CSSProperties, useEffect, useRef } from "react";
import { calm } from "@/lib/space/able";
import { BASE } from "./repo";

/** left, top, right, bottom in per cent of the picture, how far it floats, and what it is */
const LAYERS: [number, number, number, number, number, string?][] = [
  [0, 0, 100, 4.75, 1.5],
  [0, 4.75, 12.95, 97.2, 0.2],
  [12.95, 4.75, 29.4, 97.2, 0.9, "every file"],
  [29.4, 4.75, 76.1, 97.2, 0, "the code, with its links"],
  [76.1, 4.75, 100, 97.2, 2.1, "who uses it, and what it uses"],
  [0, 97.2, 100, 100, 1.2],
];

/** One picture of the app, cut along its own panels. Scrolling brings them together. */
export function Apart({ alt }: { alt: string }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const e = root.current!;
    if (calm()) return e.style.setProperty("--apart", "0");
    let [goal, now, frame, last] = [1, 1, 0, 0];
    const tick = (t: number) => {
      now += (goal - now) * (1 - Math.exp(-Math.min(0.05, (t - last) / 1000) * 9));
      last = t;
      if (Math.abs(goal - now) < 0.001) now = goal;
      e.style.setProperty("--apart", now.toFixed(4));
      frame = now === goal ? 0 : requestAnimationFrame(tick);
    };
    const update = () => {
      const r = e.getBoundingClientRect();
      if (r.top > innerHeight * 1.2 || r.bottom < -innerHeight * 0.2) return;
      const run = r.height - (e.firstElementChild as HTMLElement).offsetHeight;
      // Without room to stand still, the picture comes together on its way up the window.
      const p = run > 80 ? (innerHeight * 0.25 - r.top) / (innerHeight * 0.2 + run * 0.85) : (innerHeight - r.top) / (innerHeight * 0.75);
      const k = Math.max(0, Math.min(1, p));
      goal = 1 - k * k * (3 - 2 * k);
      if (!frame && goal !== now) {
        last = performance.now();
        frame = requestAnimationFrame(tick);
      }
    };
    addEventListener("scroll", update, { passive: true });
    addEventListener("resize", update);
    update();
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("scroll", update);
      removeEventListener("resize", update);
    };
  }, []);
  return (
    <div className="apart" ref={root}>
      <div className="apart-stage">
        <div className="apart-app" role="img" aria-label={alt}>
          {LAYERS.map(([l, t, r, b, z, name]) => (
            <div key={`${l},${t}`} style={{ left: `${l}%`, top: `${t}%`, width: `${r - l}%`, height: `${b - t}%`, "--z": z } as CSSProperties}>
              <span>
                <img src={`${BASE}/app.webp`} width={1600} height={1000} loading="lazy" alt="" style={{ width: `${10000 / (r - l)}%`, left: `${(-l / (r - l)) * 100}%`, top: `${(-t / (b - t)) * 100}%`, height: `${10000 / (b - t)}%` }} />
              </span>
              {name && <b>{name}</b>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
