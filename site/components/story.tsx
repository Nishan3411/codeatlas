"use client";

import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type { SkyData, Story as StoryData } from "~/scene/data";
import type { Label, Scene } from "~/scene/scene";
import { choose, closest, files, recorded } from "./pick";
import { BASE } from "./repo";
import { webgl } from "@/lib/space/able";

export interface Facts {
  files: number;
  lines: number;
  folder: number;
  needs: number;
  needed: number;
  definitions: number;
  long: number;
  line: number;
  users: number;
  uses: number;
}
const LAST = 6;
const LABELS = 24;
const HERO = [0, 2, 7];
/** The address of what is in view, and the stage from which each part of it holds. */
const TRAIL: [string, number][] = [["redash", 1], ["redash/", 2], ["execution.py", 3], ["enqueue_query", 5], ["104", 6]];

export function Story({ facts }: { facts: Facts }) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const names = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene>(undefined);
  const [mode, setMode] = useState<"wait" | "live" | "none">("wait");
  const [here, setHere] = useState(0);
  const [text, setText] = useState("");
  const [lit, setLit] = useState<number | null>(null);

  const stages: { title: string; text: ReactNode }[] = [
    { title: "Every file has its place.", text: "Files of one folder stay together. Large points are long files. Golden ones are needed by many others, so a change there travels far." },
    { title: `One folder, ${facts.folder} files.`, text: "This is the server. Each line is a reference that was really found: an import, a call, a class that extends another." },
    { title: `One file, ${facts.needs + facts.needed} connections.`, text: <><b className="gold">Gold</b> lines come from the {facts.needed} files that need execution.py. <b className="blue">Blue</b> ones go to the {facts.needs} that it needs itself.</> },
    { title: `Inside, ${facts.definitions} definitions.`, text: "Functions, classes and methods, in the order in which they are written. The largest is the longest. A parser finds them, so none is made up." },
    { title: "One function, and everything it touches.", text: `${facts.users} places use enqueue_query, and it uses ${facts.uses} others. A solid line is certain. A dashed one was followed through an import.` },
    { title: "And the line that does the work.", text: "Here Redash puts your query into the queue. Every underlined name leads to its definition." },
  ];

  useEffect(() => {
    const box = root.current!;
    const cv = canvas.current!;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let gone = false;
    let visible = true;
    const progress = () => {
      const r = box.getBoundingClientRect();
      return Math.max(0, Math.min(1, -r.top / Math.max(1, r.height - innerHeight))) * LAST;
    };
    const update = () => {
      const p = progress();
      setHere(Math.round(p));
      scene.current?.set(p);
    };
    const run = () => scene.current?.run(visible && !document.hidden);
    const write = (labels: Label[]) => {
      const pool = names.current?.children;
      if (!pool) return;
      for (let i = 0; i < pool.length; i++) {
        const e = pool[i] as HTMLElement;
        const l = labels[i];
        if (!l) {
          if (e.style.visibility !== "hidden") e.style.visibility = "hidden";
          continue;
        }
        if (e.textContent !== l.text) e.textContent = l.text;
        e.className = `${l.tone} side${l.side}`;
        e.style.visibility = "visible";
        e.style.opacity = l.show.toFixed(2);
        e.style.transform = `translate(${l.x.toFixed(1)}px, ${l.y.toFixed(1)}px)`;
      }
    };
    const start = async () => {
      try {
        if (!webgl()) throw new Error("no graphics card");
        const [{ createScene }, { default: sky }, { default: story }] = await Promise.all([import("~/scene/scene"), import("~/data/sky.json"), import("~/data/story.json")]);
        if (gone) return;
        const made = await createScene(cv, sky as unknown as SkyData, story as unknown as StoryData, { still: calm, small: innerWidth < 760, onReady: () => setMode("live"), onFrame: write });
        if (gone) {
          made.dispose();
          return;
        }
        scene.current = made;
        made.resize();
        made.set(progress(), true);
        run();
      } catch {
        if (!gone) setMode("none");
      }
    };
    const idle = "requestIdleCallback" in window ? requestIdleCallback(() => void start(), { timeout: 1200 }) : setTimeout(() => void start(), 200);
    const seen = new IntersectionObserver(
      ([e]) => {
        visible = !!e?.isIntersecting;
        run();
      },
      { rootMargin: "80px" },
    );
    seen.observe(box);
    const size = new ResizeObserver(() => {
      scene.current?.resize();
      update();
    });
    size.observe(cv);
    const move = (e: PointerEvent) => {
      if (e.pointerType === "mouse") scene.current?.pointer((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2);
    };
    const lost = (e: Event) => {
      e.preventDefault();
      setMode("none");
      scene.current?.run(false);
    };
    addEventListener("scroll", update, { passive: true });
    addEventListener("pointermove", move, { passive: true });
    document.addEventListener("visibilitychange", run);
    cv.addEventListener("webglcontextlost", lost);
    update();
    return () => {
      gone = true;
      if ("cancelIdleCallback" in window) cancelIdleCallback(idle as number);
      else clearTimeout(idle);
      seen.disconnect();
      size.disconnect();
      removeEventListener("scroll", update);
      removeEventListener("pointermove", move);
      document.removeEventListener("visibilitychange", run);
      cv.removeEventListener("webglcontextlost", lost);
      scene.current?.dispose();
      scene.current = undefined;
    };
  }, []);

  // A question lights the files that its answer cites.
  useEffect(() => {
    scene.current?.mark(lit === null ? [] : files(recorded[lit]!));
  }, [lit, mode]);

  const jump = (stage: number) => {
    const r = root.current!;
    scrollTo({ top: r.offsetTop + (stage / LAST) * (r.offsetHeight - innerHeight), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };

  return (
    <div className="story" ref={root} data-story data-mode={mode} data-here={here}>
      <div className="stage">
        {mode === "none" && <img className="poster" src={`${BASE}/poster.webp`} alt="The 970 files of Redash as points of light, grouped by folder and tied together by fine lines." />}
        <canvas ref={canvas} aria-hidden="true" />
        <i className="veil" />
        <div className="names-3d" ref={names} aria-hidden="true">
          {Array.from({ length: LABELS }, (_, i) => (
            <span key={i} />
          ))}
        </div>
        <nav className="depth" aria-label="How deep you are" data-on={here > 0 || undefined}>
          <ol>
            {TRAIL.map(([name, stage]) => (
              <li key={name} data-on={here >= stage || undefined}>
                <button type="button" onClick={() => jump(stage)} tabIndex={here >= stage ? 0 : -1}>
                  {name}
                </button>
              </li>
            ))}
          </ol>
        </nav>
      </div>
      <section className="chapter hero">
        <h1>
          Understand
          <br />
          any codebase.
        </h1>
        <div>
          <p className="lede">CodeAtlas reads a repository on your computer, ties every name to its definition, and answers with a file and a line.</p>
          <form
            className="hero-ask"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              choose(text.trim() || recorded[0]!.question);
            }}
          >
            <label htmlFor="hero-question">Ask this one something</label>
            <div>
              <input
                id="hero-question"
                value={text}
                maxLength={160}
                autoComplete="off"
                placeholder={recorded[0]!.question}
                onChange={(e) => {
                  setText(e.target.value);
                  const i = closest(e.target.value);
                  if (i !== null) setLit(i);
                }}
              />
              <button type="submit" className="primary">
                Ask
              </button>
            </div>
          </form>
          <ul className="hero-examples">
            {HERO.map((i) => (
              <li key={i}>
                <button type="button" onPointerEnter={() => setLit(i)} onFocus={() => setLit(i)} onClick={() => choose(recorded[i]!.question)}>
                  {recorded[i]!.question}
                </button>
              </li>
            ))}
          </ul>
        </div>
        <p className="hero-what">
          Redash, an open-source dashboard. {facts.files} files, {facts.lines.toLocaleString("en")} lines. One point is one file.
        </p>
      </section>
      {stages.map((s, i) => (
        <section className="chapter" key={s.title}>
          <div>
            <h2>{s.title}</h2>
            <p>{s.text}</p>
            {i === LAST - 1 && (
              <p className="after">
                <a className="button primary" href="#follow">
                  Follow a name yourself
                </a>
              </p>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
