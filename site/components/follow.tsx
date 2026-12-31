"use client";

import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { Code } from "@/components/Code";
import { Certainty } from "@/components/ui";
import { placeMarks, type Mark } from "@/lib/links";
import type { FileLinks } from "@/lib/types";
import index from "~/data/flask.json";
import { BASE } from "./repo";

interface Page {
  lang: string;
  content: string;
  links: FileLinks;
}
interface Step {
  /** Never the same twice, so that a page keeps its place in the pile. */
  id: number;
  path: string;
  line: number;
  name: string;
  level?: Mark["level"];
}
let next = 1;
const START: Step = { id: 0, path: "src/flask/app.py", line: 1023, name: "Flask.full_dispatch_request" };
const pages = new Map<string, Promise<Page>>();
const known = new Map(index.files.map(([path], i) => [path as string, i]));
const load = (path: string) => {
  let page = pages.get(path);
  if (!page) {
    page = fetch(`${BASE}/flask/${known.get(path)}.json`).then((r) => (r.ok ? (r.json() as Promise<Page>) : Promise.reject(new Error(String(r.status)))));
    page.catch(() => pages.delete(path));
    pages.set(path, page);
  }
  return page;
};

/** A small editor over the real source of Flask. Every link in it comes from the index. */
export function Follow() {
  const [trail, setTrail] = useState<Step[]>([START]);
  const [page, setPage] = useState<{ path: string; page: Page } | null>(null);
  const [failed, setFailed] = useState(false);
  const [near, setNear] = useState(false);
  const root = useRef<HTMLElement>(null);
  const desk = useRef<HTMLDivElement>(null);
  const here = trail[trail.length - 1]!;
  useEffect(() => {
    const seen = new IntersectionObserver(([e]) => e?.isIntersecting && (setNear(true), seen.disconnect()), { rootMargin: "500px" });
    seen.observe(root.current!);
    return () => seen.disconnect();
  }, []);
  useEffect(() => {
    if (!near) return;
    let gone = false;
    setFailed(false);
    load(here.path).then(
      (p) => !gone && setPage({ path: here.path, page: p }),
      () => !gone && setFailed(true),
    );
    return () => {
      gone = true;
    };
  }, [here.path, near]);
  const shown = page?.path === here.path ? page.page : null;
  const marks = useMemo(() => (shown ? placeMarks(shown.content, shown.links).filter((m) => known.has(m.target.path)) : []), [shown]);
  const open = (m: Mark) => {
    // The new page comes out of the name that was chosen.
    const [from, to] = [document.activeElement?.getBoundingClientRect(), desk.current?.getBoundingClientRect()];
    if (from && to) {
      desk.current!.style.setProperty("--from-x", `${((from.left + from.width / 2 - to.left) / to.width) * 100}%`);
      desk.current!.style.setProperty("--from-y", `${((from.top - to.top) / to.height) * 100}%`);
    }
    setTrail((t) => [...t.slice(-11), { id: next++, path: m.target.path, line: m.target.name_line, name: m.target.qualname, level: m.level }]);
  };
  return (
    <section className="follow" id="follow" data-theme="light" aria-labelledby="follow-title" ref={root}>
      <header>
        <h2 id="follow-title">Follow a name.</h2>
        <p className="lede">This is the source of Flask. Choose an underlined name, and you stand at its definition. Go on from there for as long as you like.</p>
      </header>
      <div className="desk-small">
        <nav aria-label="Files of Flask" className="desk-files">
          <h3>src/flask</h3>
          <ul>
            {index.files.map(([path]) => (
              <li key={path}>
                <button type="button" aria-current={path === here.path ? "page" : undefined} onClick={() => setTrail((t) => [...t.slice(-11), { id: next++, path: path as string, line: 1, name: (path as string).split("/").pop()! }])}>
                  {(path as string).replace("src/flask/", "")}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <div className="desk-code" ref={desk} style={{ "--pile": Math.min(3, trail.length - 1) } as CSSProperties}>
          {trail.slice(-4).map((s, i, all) => {
            const back = all.length - 1 - i;
            return back ? (
              <div className="sheet" key={s.id} style={{ "--back": back } as CSSProperties} aria-hidden="true">
                <p className="mono desk-where">
                  {s.path}:<b>{s.line}</b>
                </p>
              </div>
            ) : (
              <div className="sheet" key={s.id} style={{ "--back": 0 } as CSSProperties} data-new={s.id > 0 || undefined}>
                <p className="mono desk-where" aria-live="polite">
                  {s.path}:<b>{s.line}</b>
                </p>
                {shown ? (
                  <Code key={here.path} source={shown.content} lang={shown.lang} mark={here.line} scroll marks={marks} onMark={open} />
                ) : (
                  <p className="desk-wait">{failed ? "This file could not be loaded. Choose another one, or try again." : "Loading the file"}</p>
                )}
              </div>
            );
          })}
        </div>
        <div className="desk-trail">
          <h3>Your way here</h3>
          <ol>
            {trail.map((s, i) => (
              <li key={s.id} data-here={i === trail.length - 1 || undefined}>
                <button type="button" onClick={() => setTrail(trail.slice(0, i + 1))} aria-current={i === trail.length - 1 ? "step" : undefined}>
                  <b>{s.name}</b>
                  <span>
                    {s.path.replace("src/flask/", "")}:{s.line}
                  </span>
                </button>
                {s.level && <Certainty level={s.level} />}
              </li>
            ))}
          </ol>
          <button type="button" disabled={trail.length < 2} onClick={() => setTrail(trail.slice(0, -1))}>
            One step back
          </button>
        </div>
      </div>
    </section>
  );
}
