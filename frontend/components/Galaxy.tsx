"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useColours } from "@/lib/colour";
import { placeSky } from "@/lib/galaxy";
import { To, useNav } from "@/lib/nav";
import { flatStage } from "@/lib/space/flat";
import { calm, webgl } from "@/lib/space/able";
import type { Look, Name, SkyStage } from "@/lib/space/sky";
import type { GalaxyData } from "@/lib/types";
import { plural } from "./ui";

/** Every file as a body in space. Drag to turn it, point at a file to see what it is tied to. */
export function Galaxy({ data, tests = true, compact, marked, visit, onPick }: { data: GalaxyData; tests?: boolean; compact?: boolean; marked?: string[]; visit?: string; onPick?: (path: string) => void }) {
  const nav = useNav();
  const canvas = useRef<HTMLCanvasElement>(null);
  const names = useRef<HTMLDivElement>(null);
  const space = useRef<SkyStage>(undefined);
  const colours = useColours();
  const sky = useMemo(() => placeSky(data.files, data.links), [data]);
  const place = useMemo(() => new Map(data.files.map((f, i) => [f.path, i])), [data]);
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
  const [over, setOver] = useState<number | null>(null);
  const [group, setGroup] = useState<number | null>(null);
  // Turning by itself ends when the reader asks for it, and never starts for those who want less movement.
  const [turning, setTurning] = useState(false);
  const [depth, setDepth] = useState<"wait" | "deep" | "flat">("wait");
  // Parents pass a new list each time. Only another content is another answer.
  const listed = marked?.join("\n") ?? "";
  const chosen = useMemo(() => listed.split("\n").map((path) => place.get(path)).filter((i) => i !== undefined), [listed, place]);
  const look = useMemo<Look | null>(() => colours && { tests, over, group, chosen, visit: place.get(visit ?? "") ?? null, turning, colours }, [colours, tests, over, group, chosen, visit, place, turning]);
  const latest = useRef(look);
  latest.current = look;
  const able = colours !== null;

  useEffect(() => setTurning(!calm()), []);
  useEffect(() => {
    if (!able) return;
    let gone = false;
    setDepth(webgl() ? "wait" : "flat");
    const flat = () => !gone && setDepth("flat");
    if (!webgl()) return;
    void import("@/lib/space/sky")
      .then(({ skyStage }) => skyStage(canvas.current!, data, sky, latest.current!, { still: calm(), onNames: write, onLost: flat }))
      .then((made) => {
        if (gone) return made.dispose();
        space.current = made;
        made.look(latest.current!);
        setDepth("deep");
      })
      .catch(flat);
    return () => {
      gone = true;
      space.current?.dispose();
      space.current = undefined;
    };
  }, [able, data, sky]);
  useEffect(() => {
    if (depth !== "flat" || !latest.current) return;
    space.current?.dispose();
    space.current = flatStage(canvas.current!, data, sky, latest.current);
    return () => {
      space.current?.dispose();
      space.current = undefined;
    };
  }, [depth, data, sky]);
  useEffect(() => {
    if (look) space.current?.look(look);
  }, [look, depth]);

  const write = (list: Name[]) => {
    const pool = names.current?.children;
    if (!pool) return;
    for (let i = 0; i < pool.length; i++) {
      const e = pool[i] as HTMLElement;
      const l = list[i];
      if (!l) {
        if (e.className) e.className = "";
        continue;
      }
      if (e.textContent !== l.text) e.textContent = l.text;
      if (e.className !== l.tone) e.className = l.tone;
      e.style.opacity = l.show.toFixed(2);
      e.style.transform = `translate(${l.x.toFixed(1)}px, ${l.y.toFixed(1)}px) translate(-50%, -50%)`;
    }
  };
  // The wheel zooms only with Ctrl or a pinch, so that the page can still be scrolled over the picture.
  useEffect(() => {
    const cv = canvas.current!;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      space.current?.zoom(Math.exp(-e.deltaY * 0.01));
    };
    cv.addEventListener("wheel", wheel, { passive: false });
    return () => cv.removeEventListener("wheel", wheel);
  }, [depth]);
  const hit = (e: { clientX: number; clientY: number }) => {
    const box = canvas.current!.getBoundingClientRect();
    return space.current?.hit(e.clientX - box.left, e.clientY - box.top) ?? null;
  };
  const open = (path: string) => nav.go({ view: "files", path });
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const file = over === null ? null : data.files[over]!;
  return (
    <figure className="galaxy" data-compact={compact || undefined} data-depth={depth}>
      <canvas
        key={depth === "flat" ? "flat" : "deep"}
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
          space.current?.turn(dx, e.pointerType === "mouse" || e.shiftKey ? dy : 0, e.shiftKey);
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
      <div className="galaxy-names" ref={names} aria-hidden="true">
        {Array.from({ length: 26 }, (_, i) => (
          <span key={i} />
        ))}
      </div>
      <div className="galaxy-tools">
        {depth !== "flat" && (
          <button type="button" className="quiet" aria-pressed={turning} onClick={() => setTurning(!turning)}>
            {turning ? "Stop turning" : "Turn"}
          </button>
        )}
        <button type="button" className="icon-button" aria-label="Zoom out" onClick={() => space.current?.zoom(1 / 1.4)}>
          −
        </button>
        <button type="button" className="icon-button" aria-label="Zoom in" onClick={() => space.current?.zoom(1.4)}>
          +
        </button>
        <button type="button" className="quiet" onClick={() => space.current?.reset()}>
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
            <span className="heat" aria-hidden="true" /> Colour and height: needed by few files, or by many. Size: lines of code.{chosen.length > 1 && " The gold line joins the marked files in the order of the answer."}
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
