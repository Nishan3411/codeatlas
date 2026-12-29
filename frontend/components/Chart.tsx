"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { curve, layout } from "@/lib/layout";
import { useNav, type Place } from "@/lib/nav";
import type { Confidence } from "@/lib/types";

export interface ChartNode {
  id: string;
  label: string;
  detail: string;
  title: string;
  place: Place;
  tone?: "center" | "test" | "plain";
}
export interface ChartEdge {
  src: string;
  dst: string;
  style: Confidence | "cycle";
  label?: string;
  weight?: number;
  title: string;
}

const CHAR = 7.9;
const shorten = (text: string, max: number) => (text.length <= max ? text : `…${text.slice(1 - max)}`);

/** Draws nodes as land with a depth contour around it, and references as courses between them. */
export function Chart({ nodes, edges, label }: { nodes: ChartNode[]; edges: ChartEdge[]; label: string }) {
  const { href } = useNav();
  const router = useRouter();
  const frame = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  const [fit, setFit] = useState(1);
  const [active, setActive] = useState<string | null>(null);

  const sized = useMemo(
    () =>
      nodes.map((n) => {
        const text = shorten(n.label, 34);
        return { ...n, text, width: Math.max(96, Math.max(text.length * CHAR, n.detail.length * 6.4) + 28), height: 48 };
      }),
    [nodes],
  );
  const plan = useMemo(() => layout(
        // Leave room for the contour, so that arrowheads end outside it.
        sized.map((n) => ({ id: n.id, width: n.width + 12, height: n.height + 12 })),
        edges.map((e) => ({ src: e.src, dst: e.dst, back: e.style === "cycle" })),
      ), [sized, edges]);
  const styles = useMemo(() => new Map(edges.map((e) => [`${e.src}\0${e.dst}`, e])), [edges]);
  const heaviest = Math.max(1, ...edges.map((e) => e.weight ?? 1));

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const measure = () => setFit(Math.min(1, Math.max(0.45, (element.clientWidth - 2) / plan.width)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [plan.width]);
  const scale = zoom ?? fit;

  // Bring the subject into view when the drawing is larger than its frame.
  const center = sized.find((n) => n.tone === "center");
  useEffect(() => {
    const at = center && plan.nodes.get(center.id);
    const element = frame.current;
    if (!at || !element) return;
    element.scrollTo({ left: (at.x - plan.left) * scale - element.clientWidth / 2, top: (at.y - plan.top) * scale - element.clientHeight / 2 });
  }, [center, plan, scale]);

  const near = (id: string) =>
    active === null || id === active || styles.has(`${active}\0${id}`) || styles.has(`${id}\0${active}`);

  return (
    <figure className="chart">
      <div className="chart-tools">
        <button type="button" onClick={() => setZoom(Math.max(0.3, scale / 1.25))} aria-label="Zoom out">
          −
        </button>
        <output aria-label="Zoom">{Math.round(scale * 100)}%</output>
        <button type="button" onClick={() => setZoom(Math.min(2.5, scale * 1.25))} aria-label="Zoom in">
          +
        </button>
        <button type="button" onClick={() => setZoom(null)}>
          Fit
        </button>
      </div>
      <div className="chart-frame" ref={frame} tabIndex={0} role="group" aria-label={label}>
        <svg width={plan.width * scale} height={plan.height * scale} viewBox={`${plan.left} ${plan.top} ${plan.width} ${plan.height}`}>
          <defs>
            {["ink", "cycle"].map((id) => (
              <marker key={id} id={`tip-${id}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto" markerUnits="userSpaceOnUse">
                <path d="M0,0.8 L7.5,4 L0,7.2 z" className={`tip ${id}`} />
              </marker>
            ))}
          </defs>
          {plan.courses.map((c) => {
            const edge = styles.get(`${c.src}\0${c.dst}`);
            if (!edge) return null;
            const quiet = active !== null && c.src !== active && c.dst !== active;
            const middle = c.points[Math.floor(c.points.length / 2)];
            return (
              <g key={`${c.src}-${c.dst}`} className={quiet ? "faded" : undefined}>
                <path
                  d={curve(c.points)}
                  className={`course ${edge.style}`}
                  style={{ strokeWidth: 1.1 + 2.6 * Math.sqrt(((edge.weight ?? 1) - 1) / heaviest) }}
                  markerEnd={`url(#tip-${edge.style === "cycle" ? "cycle" : "ink"})`}
                >
                  <title>{edge.title}</title>
                </path>
                {edge.label && middle && (
                  <text x={middle.x} y={middle.y - 5} className="sounding" textAnchor="middle">
                    {edge.label}
                  </text>
                )}
              </g>
            );
          })}
          {sized.map((n) => {
            const at = plan.nodes.get(n.id)!;
            const target = href(n.place);
            return (
              <g key={n.id} transform={`translate(${at.x - n.width / 2},${at.y - n.height / 2})`}>
              <a
                href={target}
                className={`island ${n.tone ?? "plain"}${near(n.id) ? "" : " faded"}`}
                onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey) return;
                  event.preventDefault();
                  router.push(target);
                }}
                onMouseEnter={() => setActive(n.id)}
                onMouseLeave={() => setActive(null)}
                onFocus={() => setActive(n.id)}
                onBlur={() => setActive(null)}
              >
                <title>{n.title}</title>
                <rect x={-5} y={-5} width={n.width + 10} height={n.height + 10} rx={15} className="contour" />
                <rect width={n.width} height={n.height} rx={10} className="land" />
                <text x={n.width / 2} y={20} textAnchor="middle" className="island-name">
                  {n.text}
                </text>
                <text x={n.width / 2} y={38} textAnchor="middle" className="island-detail">
                  {n.detail}
                </text>
              </a>
              </g>
            );
          })}
        </svg>
      </div>
    </figure>
  );
}
