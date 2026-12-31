"use client";

import { type KeyboardEvent, useRef, useState } from "react";
import { Certainty } from "@/components/ui";
import type { Confidence } from "@/lib/types";
import sample from "../../eval/results/edge_sample.json";

const LEVELS: [Confidence, string][] = [
  ["exact", "The definition is visible from the reference: same file, class or package."],
  ["import", "Followed through an import, or through the declared type of the receiver."],
  ["name", "Only the name matches. The type of the receiver is unknown."],
];
type Edge = (typeof sample.edges)[number];
const right = (e: Edge) => e.verdict === "correct";
const rows = LEVELS.map(([level, help]) => ({ level, help, edges: sample.edges.filter((e) => e.confidence === level).sort((a, b) => Number(right(b)) - Number(right(a))) }));

export function Sure() {
  const [at, setAt] = useState<[number, number]>([2, 30]);
  const box = useRef<HTMLDivElement>(null);
  const edge = rows[at[0]]!.edges[at[1]]!;
  const key = (e: KeyboardEvent) => {
    const step = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] }[e.key];
    if (!step) return;
    e.preventDefault();
    const row = Math.max(0, Math.min(2, at[0] + step[0]!));
    const next: [number, number] = [row, Math.max(0, Math.min(rows[row]!.edges.length - 1, at[1] + step[1]!))];
    setAt(next);
    box.current?.querySelector<HTMLElement>(`[data-at="${next}"]`)?.focus();
  };
  return (
    <section className="sure" aria-labelledby="sure-title">
      <header>
        <h2 id="sure-title">It tells you when it is guessing.</h2>
        <p className="lede">
          Code does not always say what it calls. So each reference has one of three levels. To see what they are worth, {sample.edges.length} references were drawn at random from four projects and compared with the
          source. An AI agent was the judge, not a person.
        </p>
      </header>
      <div ref={box} onKeyDown={key}>
        {rows.map((r, i) => (
          <div className="sure-row" key={r.level}>
            <div>
              <h3>
                <Certainty level={r.level} />
              </h3>
              <p>{r.help}</p>
            </div>
            <div className="sure-lines" role="group" aria-label={`${r.edges.length} references of the level ${r.level}. Use the arrow keys.`}>
              {r.edges.map((e, k) => {
                const on = at[0] === i && at[1] === k;
                return (
                  <button type="button" key={k} data-at={`${i},${k}`} data-right={right(e) || undefined} aria-pressed={on} tabIndex={on ? 0 : -1} aria-label={`${e.in} to ${e.target_name}: ${right(e) ? "right" : "wrong"}`} onClick={() => setAt([i, k])} onPointerEnter={(p) => p.pointerType === "mouse" && setAt([i, k])}>
                    <svg viewBox="0 0 12 44" aria-hidden="true">
                      {right(e) ? <line x1="6" y1="2" x2="6" y2="42" className={`course ${r.level}`} /> : <path d="M6 2v13M6 29v13M2.500 18.500l7 7M9.500 18.500l-7 7" />}
                    </svg>
                  </button>
                );
              })}
            </div>
            <p className="sure-count">
              <b>{r.edges.filter(right).length}</b> of {r.edges.length} right
            </p>
          </div>
        ))}
      </div>
      <div className="sure-one" aria-live="polite">
        <p>
          <b>{right(edge) ? "Right" : "Wrong"}</b> <code>{edge.code}</code>
        </p>
        <p className="hint mono">
          {edge.repo}, {edge.at}. Taken for {edge.target_name} in {edge.target}
        </p>
      </div>
    </section>
  );
}
