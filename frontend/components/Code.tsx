"use client";

import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { highlight, type Span } from "@/lib/highlight";
import type { Mark } from "@/lib/links";
import { To } from "@/lib/nav";

const CHUNK = 120;

/** One line, with a link on every name whose definition is known. */
function Line({ spans, marks, onMark }: { spans: Span[]; marks: Mark[]; onMark?: (m: Mark) => void }) {
  const out: ReactNode[] = [];
  let at = 0;
  let next = 0;
  spans.forEach((span, i) => {
    let text = span.text;
    const paint = (part: string, key: string) => part && out.push(span.kind ? <span key={key} className={`t-${span.kind}`}>{part}</span> : part);
    while (next < marks.length && marks[next]!.from < at + text.length) {
      const m = marks[next]!;
      if (m.from < at || m.to > at + text.length) {
        next++;
        continue;
      }
      paint(text.slice(0, m.from - at), `${i}-${m.from}a`);
      const name = text.slice(m.from - at, m.to - at);
      const title = `${m.target.kind} ${m.target.qualname}, ${m.target.path}:${m.target.name_line} (${m.level})`;
      out.push(
        onMark ? (
          <button type="button" key={m.from} className={`ref ${m.level}`} title={title} onClick={() => onMark(m)}>
            {name}
          </button>
        ) : (
          <To key={m.from} className={`ref ${m.level}`} title={title} place={{ view: "files", path: m.target.path, line: m.target.name_line }}>
            {name}
          </To>
        ),
      );
      text = text.slice(m.to - at);
      at = m.to;
      next++;
    }
    paint(text, `${i}z`);
    at += text.length;
  });
  return <>{out}</>;
}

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
  marks,
  onMark,
}: {
  source: string;
  lang: string;
  first?: number;
  mark?: number;
  end?: number;
  path?: string;
  scroll?: boolean;
  flags?: Map<number, string>;
  marks?: Mark[];
  onMark?: (m: Mark) => void;
}) {
  const lines = useMemo(() => highlight(source, lang), [source, lang]);
  const byLine = useMemo(() => Map.groupBy(marks ?? [], (m) => m.line), [marks]);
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
      <div key={start} className="chunk" style={{ containIntrinsicSize: `auto ${part.length * (path ? 24 : 20)}px` }}>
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
                <Line spans={spans} marks={byLine.get(number) ?? []} onMark={onMark} />
                {"\n"}
              </span>
            </div>
          );
        })}
      </div>,
    );
  }
  return (
    <div className={`code${scroll ? " tall" : ""}${path ? " linked" : ""}`} ref={box} tabIndex={0} role="group" aria-label={path ? `Source of ${path}` : "Source"}>
      {chunks}
    </div>
  );
}
