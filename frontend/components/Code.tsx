"use client";

import { useEffect, useMemo, useRef } from "react";
import { highlight } from "@/lib/highlight";
import { To } from "@/lib/nav";

const CHUNK = 120;

/** Source text with real line numbers. Off-screen chunks are skipped by the browser, so long files stay quick. */
export function Code({
  source,
  lang,
  first = 1,
  mark,
  end,
  path,
  scroll = false,
  flags,
}: {
  source: string;
  lang: string;
  first?: number;
  mark?: number;
  end?: number;
  path?: string;
  scroll?: boolean;
  flags?: Map<number, string>;
}) {
  const lines = useMemo(() => highlight(source, lang), [source, lang]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!scroll || mark === undefined || !box.current) return;
    const line = box.current.querySelector<HTMLElement>(`[data-line="${mark}"]`);
    if (line) box.current.scrollTop += line.getBoundingClientRect().top - box.current.getBoundingClientRect().top - 80;
  }, [mark, scroll, source]);

  const chunks = [];
  for (let start = 0; start < lines.length; start += CHUNK) {
    const part = lines.slice(start, start + CHUNK);
    chunks.push(
      <div key={start} className="chunk" style={{ containIntrinsicSize: `auto ${part.length * 20}px` }}>
        {part.map((spans, i) => {
          const number = first + start + i;
          const marked = mark !== undefined && number >= mark && number <= (end ?? mark);
          const flag = flags?.get(number);
          return (
            <div key={number} data-line={number} className={`row${marked ? " marked" : ""}${flag ? " flagged" : ""}`} title={flag}>
              {path ? (
                <To className="gutter" place={{ view: "files", path, line: number }} aria-label={`Line ${number}`}>
                  {number}
                </To>
              ) : (
                <span className="gutter">{number}</span>
              )}
              <span className="text">
                {spans.map((s, j) => (s.kind ? <span key={j} className={`t-${s.kind}`}>{s.text}</span> : s.text))}
                {"\n"}
              </span>
            </div>
          );
        })}
      </div>,
    );
  }
  return (
    <div className={`code${scroll ? " tall" : ""}`} ref={box} tabIndex={0} role="group" aria-label={path ? `Source of ${path}` : "Source"}>
      {chunks}
    </div>
  );
}
