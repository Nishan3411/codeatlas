"use client";

import dynamic from "next/dynamic";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Certainty, Prose } from "@/components/ui";
import { Code } from "@/components/Code";
import type { GalaxyData } from "@/lib/types";
import type { SkyData } from "~/scene/data";
import { choose, closest, files, onChoose, recorded } from "./pick";

const Galaxy = dynamic(() => import("@/components/Galaxy").then((m) => m.Galaxy), { ssr: false });

export function Ask() {
  const [at, setAt] = useState(0);
  const [text, setText] = useState(recorded[0]!.question);
  const [said, setSaid] = useState("");
  const [cite, setCite] = useState<string | null>(null);
  const [sky, setSky] = useState<GalaxyData | null>(null);
  const root = useRef<HTMLElement>(null);
  const source = useRef<HTMLDivElement>(null);
  const answer = recorded[at]!;
  const cited = useMemo(() => files(answer), [answer]);
  const first = answer.sections[0]!.statements[0]!.citations[0]!;
  const key = cite && answer.excerpts[cite] ? cite : `${first.path}:${first.line}`;
  const [start, excerpt] = answer.excerpts[key]!;
  const cut = key.lastIndexOf(":");
  const [path, line] = [key.slice(0, cut), Number(key.slice(cut + 1))];

  const ask = (value: string) => {
    const i = closest(value);
    if (i === null) {
      setText(value);
      setSaid("That is not among the recorded questions. This page has no server behind it. Your own CodeAtlas answers any question.");
      return;
    }
    setAt(i);
    setCite(null);
    setText(recorded[i]!.question);
    setSaid(recorded[i]!.question === value ? "" : "The closest recorded question is shown.");
  };
  useEffect(() => onChoose(ask), []);
  useEffect(() => {
    const seen = new IntersectionObserver(
      ([e]) => {
        if (!e?.isIntersecting) return;
        seen.disconnect();
        void import("~/data/sky.json").then(({ default: d }) => {
          const { files: all, links } = d as unknown as SkyData;
          setSky({ files: all.map(([p, lang, lines, symbols, is_test]) => ({ path: p, lang, lines, symbols, is_test })), links: links.map(([a, b, n]) => [a, b, n, "import"]) });
        });
      },
      { rootMargin: "300px" },
    );
    seen.observe(root.current!);
    return () => seen.disconnect();
  }, []);
  const show = (place: string) => {
    setCite(place);
    if (innerWidth < 1000) source.current?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };

  return (
    <section className="ask" id="ask" aria-labelledby="ask-title" ref={root}>
      <header>
        <h2 id="ask-title">Ask where something is.</h2>
        <p className="lede">The answer is put together from the index, not written by a language model. So it is a little dry, and every sentence has its line.</p>
      </header>
      <div className="ask-body">
        <div className="ask-left">
          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              ask(text.trim());
            }}
          >
            <label htmlFor="question">Question about Redash</label>
            <div>
              <input id="question" value={text} maxLength={160} autoComplete="off" onChange={(e) => setText(e.target.value)} />
              <button type="submit" className="primary">
                Ask
              </button>
            </div>
          </form>
          <p className="said" role="status">
            {said}
          </p>
          <ul className="questions" aria-label="Recorded questions">
            {recorded.map((r, i) => (
              <li key={r.question}>
                <button type="button" aria-pressed={i === at} onClick={() => choose(r.question)}>
                  {r.question}
                </button>
              </li>
            ))}
          </ul>
          <div className="answer-text">
            {answer.question.includes("cake") && <p className="wry">It always answers, even this. If nothing fits, you get whatever shares a word or a meaning, so read the lines before you trust them.</p>}
            {answer.sections.map((s) => (
              <section key={s.title}>
                <h3>{s.title}</h3>
                <ol>
                  {s.statements.map((x) => (
                    <li key={x.text}>
                      <p>
                        <Prose text={x.text} /> {x.confidence && <Certainty level={x.confidence} />}
                      </p>
                      {x.citations.map((c) => {
                        const place = `${c.path}:${c.line}`;
                        return (
                          <button type="button" key={place} className="cite" aria-pressed={place === key} onClick={() => show(place)}>
                            {c.path}
                            <b>:{c.line}</b>
                          </button>
                        );
                      })}
                    </li>
                  ))}
                </ol>
              </section>
            ))}
            <p className="hint">Recorded from CodeAtlas on Redash. The first {Math.max(...answer.sections.map((s) => s.statements.length))} statements of each part are shown.</p>
          </div>
        </div>
        <div className="ask-right">
          <div className="ask-sky">{sky ? <Galaxy data={sky} compact marked={cited} visit={cite ? path : undefined} onPick={(p) => { const hit = Object.keys(answer.excerpts).find((k) => k.startsWith(`${p}:`)); if (hit) setCite(hit); }} /> : null}</div>
          <div className="ask-source" ref={source}>
            <p className="mono" aria-live="polite">
              {path}:<b>{line}</b>
            </p>
            <Code source={excerpt} lang={path.endsWith(".py") ? "python" : "typescript"} first={start} mark={line} />
          </div>
        </div>
      </div>
    </section>
  );
}
