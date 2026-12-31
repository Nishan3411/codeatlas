"use client";

import { useMemo, useState } from "react";
import type { Confidence, Impact } from "@/lib/types";
import { useNav } from "@/lib/nav";
import { plural } from "./ui";

const SIZE = 460;
const MOST = 220;

/** The reach of a change as rings: the subject in the middle, direct dependents around it, theirs further out. */
export function Rings({ data, onPick }: { data: Impact; onPick?: (path: string, line: number) => void }) {
  const nav = useNav();
  const [over, setOver] = useState<string | null>(null);
  const files = useMemo(() => {
    const all = [...data.files.map((f) => ({ ...f, test: false })), ...data.tests.map((f) => ({ ...f, test: true }))];
    return all.sort((a, b) => a.depth - b.depth || a.path.localeCompare(b.path)).slice(0, MOST);
  }, [data]);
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
  const on = dots.find((d) => d.path === over);
  const total = data.files.length + data.tests.length;
  const dash: Record<Confidence, string | undefined> = { exact: undefined, import: "3 2", name: "1 2" };
  return (
    <figure className="rings">
      <svg viewBox={`0 ${SIZE / 2 - half} ${SIZE} ${half * 2}`} role="img" aria-label={`${plural(total, "file")} in ${plural(depths.length, "ring")}, by the number of steps. The lists below name them.`}>
        {depths.map((depth, i) => (
          <g key={depth}>
            <circle cx={SIZE / 2} cy={SIZE / 2} r={step * (i + 1)} className="ring" />
          </g>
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
            onClick={() => (onPick ? onPick(d.path, d.line) : nav.go({ view: "files", path: d.path, line: d.line }))}
          />
        ))}
        <circle cx={SIZE / 2} cy={SIZE / 2} r="9" className="subject-dot" />
        {depths.map((depth, i) => (
          <text key={depth} x={SIZE / 2} y={SIZE / 2 + step * (i + 1) + 4} className="ring-name" textAnchor="middle">
            {depth === 1 ? "direct" : `${depth} steps`}
          </text>
        ))}
      </svg>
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
