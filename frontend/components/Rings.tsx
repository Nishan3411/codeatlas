"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useColours } from "@/lib/colour";
import { useNav } from "@/lib/nav";
import { calm, webgl } from "@/lib/space/able";
import type { Tag, WaveStage } from "@/lib/space/wave";
import type { Confidence, Impact } from "@/lib/types";
import { plural } from "./ui";

const SIZE = 460;
const MOST = 220;

/** The reach of a change: it falls into water, and the wave lifts the direct dependents first, then theirs. */
export function Rings({ data, onPick }: { data: Impact; onPick?: (path: string, line: number) => void }) {
  const nav = useNav();
  const colours = useColours();
  const canvas = useRef<HTMLCanvasElement>(null);
  const tags = useRef<HTMLDivElement>(null);
  const space = useRef<WaveStage>(undefined);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const [depth, setDepth] = useState<"wait" | "deep" | "flat">("wait");
  const [over, setOver] = useState<string | null>(null);
  const files = useMemo(() => {
    const all = [...data.files.map((f) => ({ ...f, test: false })), ...data.tests.map((f) => ({ ...f, test: true }))];
    return all.sort((a, b) => a.depth - b.depth || a.path.localeCompare(b.path)).slice(0, MOST);
  }, [data]);
  const latest = useRef({ files, colours });
  latest.current = { files, colours };
  const able = colours !== null;

  useEffect(() => {
    if (!able) return;
    let gone = false;
    const flat = () => !gone && setDepth("flat");
    if (!webgl()) return void flat();
    const write = (list: Tag[]) => {
      const pool = tags.current?.children;
      if (!pool) return;
      for (let i = 0; i < pool.length; i++) {
        const e = pool[i] as HTMLElement;
        const t = list[i];
        e.className = t ? (t.on ? "on" : "in") : "";
        if (!t) continue;
        if (e.textContent !== t.text) e.textContent = t.text;
        e.style.transform = `translate(${t.x.toFixed(1)}px, ${t.y.toFixed(1)}px) translate(-50%, -50%)`;
      }
    };
    void import("@/lib/space/wave")
      .then(({ waveStage }) => waveStage(canvas.current!, latest.current.files, latest.current.colours!, { still: calm(), onTags: write, onLost: flat }))
      .then((made) => {
        if (gone) return made.dispose();
        space.current = made;
        setDepth("deep");
      })
      .catch(flat);
    return () => {
      gone = true;
      space.current?.dispose();
      space.current = undefined;
    };
  }, [able]);
  useEffect(() => space.current?.set(files), [files]);
  useEffect(() => void (colours && space.current?.colours(colours)), [colours]);
  useEffect(() => space.current?.over(over), [over]);

  const open = (path: string) => {
    const f = files.find((x) => x.path === path);
    if (f) onPick ? onPick(f.path, f.line) : nav.go({ view: "files", path: f.path, line: f.line });
  };
  const hit = (e: { clientX: number; clientY: number }) => {
    const box = canvas.current!.getBoundingClientRect();
    return space.current?.hit(e.clientX - box.left, e.clientY - box.top) ?? null;
  };
  const on = files.find((d) => d.path === over);
  const total = data.files.length + data.tests.length;
  const rings = new Set(files.map((f) => f.depth)).size;
  const label = `${plural(total, "file")} in ${plural(rings, "ring")}, by the number of steps. The lists name them.`;
  return (
    <figure className="rings" data-depth={depth}>
      {depth === "flat" ? (
        <Flat files={files} over={over} setOver={setOver} open={open} label={label} />
      ) : (
        <div className="rings-water">
          <canvas
            ref={canvas}
            role="img"
            aria-label={label}
            style={{ cursor: over ? "pointer" : "grab" }}
            onPointerDown={(e) => {
              drag.current = { x: e.clientX, y: e.clientY, moved: false };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d) return void (e.pointerType === "mouse" && setOver(hit(e)));
              const [dx, dy] = [e.clientX - d.x, e.clientY - d.y];
              if (!d.moved && Math.hypot(dx, dy) < 5) return;
              Object.assign(d, { x: e.clientX, y: e.clientY, moved: true });
              space.current?.turn(dx, e.pointerType === "mouse" ? dy : 0);
            }}
            onPointerUp={(e) => {
              const d = drag.current;
              drag.current = null;
              if (!d || d.moved) return;
              const path = hit(e);
              // A finger has no hover, so the first tap shows the file and the second one opens it.
              if (e.pointerType !== "mouse" && path !== over) setOver(path);
              else if (path) open(path);
            }}
            onPointerCancel={() => (drag.current = null)}
            onPointerLeave={(e) => e.pointerType === "mouse" && !drag.current && setOver(null)}
          />
          <div className="rings-tags" ref={tags} aria-hidden="true">
            {Array.from({ length: 13 }, (_, i) => (
              <span key={i} />
            ))}
          </div>
          <button type="button" className="quiet" onClick={() => space.current?.drop()}>
            Again
          </button>
        </div>
      )}
      <figcaption>
        {on ? (
          <span className="mono">
            {on.path}:{on.line}
          </span>
        ) : (
          <>
            <i className="key-dot" /> source file <i className="key-dot test" /> test file
            {total > MOST && `. The nearest ${MOST} of ${total} are drawn.`}
          </>
        )}
      </figcaption>
    </figure>
  );
}

interface Dot {
  path: string;
  depth: number;
  line: number;
  test: boolean;
  confidence: Confidence;
}

/** The same rings seen from above, for a browser without WebGL. */
function Flat({ files, over, setOver, open, label }: { files: Dot[]; over: string | null; setOver: (path: string | null) => void; open: (path: string) => void; label: string }) {
  const depths = [...new Set(files.map((f) => f.depth))];
  const step = Math.min(120, (SIZE / 2 - 22) / Math.max(1, depths.length));
  const half = step * depths.length + 22;
  const dots = depths.flatMap((depth, ring) => {
    const here = files.filter((f) => f.depth === depth);
    const r = step * (ring + 1);
    // Too many for one circle: use two or three close to each other.
    const lanes = Math.max(1, Math.min(4, Math.ceil(here.length / ((2 * Math.PI * r) / 12))));
    return here.map((f, i) => {
      const at = (i / here.length) * Math.PI * 2 - Math.PI / 2 + ring * 0.4;
      const own = r - (i % lanes) * Math.min(11, (step * 0.7) / lanes);
      return { ...f, x: SIZE / 2 + Math.cos(at) * own, y: SIZE / 2 + Math.sin(at) * own };
    });
  });
  const dash: Record<Confidence, string | undefined> = { exact: undefined, import: "3 2", name: "1 2" };
  return (
    <svg viewBox={`0 ${SIZE / 2 - half} ${SIZE} ${half * 2}`} role="img" aria-label={label}>
      {depths.map((depth, i) => (
        <circle key={depth} cx={SIZE / 2} cy={SIZE / 2} r={step * (i + 1)} className="ring" />
      ))}
      {dots.map((d) => (
        <circle
          key={d.path}
          cx={d.x}
          cy={d.y}
          r={d.path === over ? 7 : 4.5}
          className={d.test ? "dot test" : "dot"}
          strokeDasharray={dash[d.confidence]}
          onPointerEnter={() => setOver(d.path)}
          onPointerLeave={() => setOver(null)}
          onClick={() => open(d.path)}
        />
      ))}
      <circle cx={SIZE / 2} cy={SIZE / 2} r="9" className="subject-dot" />
      {depths.map((depth, i) => (
        <text key={depth} x={SIZE / 2} y={SIZE / 2 + step * (i + 1) + 4} className="ring-name" textAnchor="middle">
          {depth === 1 ? "direct" : `${depth} steps`}
        </text>
      ))}
    </svg>
  );
}
