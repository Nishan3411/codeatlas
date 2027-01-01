"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import type { Confidence, Impact, SymbolRef } from "@/lib/types";
import reach from "~/data/reach.json";

const Rings = dynamic(() => import("@/components/Rings").then((m) => m.Rings), { ssr: false });
type Row = [string, number, Confidence, number, 0 | 1];
const all = reach as unknown as { target: SymbolRef; files: Row[] }[];
const SAID: Record<string, string> = {
  enqueue_query: "Puts a query into the queue.",
  gen_query_hash: "Decides whether two queries are the same.",
  "User.verify_password": "Compares a password with its hash.",
  "Alert.evaluate": "Decides whether an alert fires.",
  Query: "The model of a saved query.",
};

export function Change() {
  const [at, setAt] = useState(1);
  const [steps, setSteps] = useState(2);
  const [over, setOver] = useState<string | null>(null);
  const one = all[at]!;
  const most = Math.max(...one.files.map((f) => f[1]));
  const depth = Math.min(steps, most);
  const inside = useMemo(() => one.files.filter((f) => f[1] <= depth), [one, depth]);
  const data = useMemo(() => {
    const rows = (t: 0 | 1) => inside.filter((f) => f[4] === t).map(([path, d, confidence, line]) => ({ path, depth: d, confidence, line }));
    return { files: rows(0), tests: rows(1) } as unknown as Impact;
  }, [inside]);
  const count = (t: 0 | 1) => inside.filter((f) => f[4] === t).length;
  return (
    <section className="change" aria-labelledby="change-title">
      <header>
        <h2 id="change-title">See what a change would reach.</h2>
        <p className="lede">Before you touch a function, look at who depends on it, who depends on them, and which tests cover the way.</p>
      </header>
      <div className="change-body">
        <div>
          <fieldset className="targets">
            <legend>You change</legend>
            {all.map((r, i) => (
              <label key={r.target.qualname}>
                <input type="radio" name="target" checked={i === at} onChange={() => setAt(i)} />
                <code>{r.target.qualname}</code>
                <span>{SAID[r.target.qualname]}</span>
              </label>
            ))}
          </fieldset>
          <label className="steps-label" htmlFor="steps">
            Steps away <output htmlFor="steps">{depth}</output>
          </label>
          <input id="steps" type="range" min={1} max={most} value={depth} onChange={(e) => setSteps(Number(e.target.value))} aria-valuetext={`${depth} of ${most}`} />
          <dl className="counts" aria-live="polite">
            <div>
              <dd>{count(0)}</dd>
              <dt>source files</dt>
            </div>
            <div>
              <dd>{count(1)}</dd>
              <dt>test files</dt>
            </div>
          </dl>
          <p className="hint">Calls through callbacks, containers and reflection are not visible to any static analysis. A short list is no proof that nothing else breaks.</p>
        </div>
        <div className="change-rings">
          <Rings data={data} onPick={(path, line) => setOver(`${path}:${line}`)} />
        </div>
        <ol className="change-files" aria-label="The files, nearest first" tabIndex={0}>
          {[...inside]
            .sort((a, b) => a[1] - b[1] || a[4] - b[4] || (a[0] < b[0] ? -1 : 1))
            .map(([path, d, , line, test]) => (
              <li key={path} data-on={over === `${path}:${line}` || undefined}>
                <span className="mono">
                  {path}:{line}
                </span>
                <span>
                  {d === 1 ? "direct" : `${d} steps`}
                  {test ? ", test" : ""}
                </span>
              </li>
            ))}
        </ol>
      </div>
    </section>
  );
}
