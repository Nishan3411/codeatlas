"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { ApiError, Loaded } from "@/lib/api";
import type { Confidence } from "@/lib/types";

export const LEVELS: Record<Confidence, { label: string; help: string }> = {
  exact: { label: "exact", help: "The definition is visible from the reference: same file, class or package." },
  import: { label: "import", help: "Followed through imports, or through the declared or constructed type of the receiver." },
  name: { label: "name only", help: "A guess: the receiver's type is unknown and only the method name matches." },
};

/** Certainty is drawn like a course on a chart: solid, dashed, dotted. Colour is never the only sign. */
export function Certainty({ level }: { level: Confidence }) {
  return (
    <span className={`certainty ${level}`} title={LEVELS[level].help}>
      <svg width="22" height="6" aria-hidden="true">
        <line x1="1" y1="3" x2="21" y2="3" className={`course ${level}`} />
      </svg>
      {LEVELS[level].label}
    </span>
  );
}

export function CertaintyLegend({ levels = ["exact", "import", "name"] }: { levels?: Confidence[] }) {
  return (
    <dl className="legend">
      {levels.map((level) => (
        <div key={level}>
          <dt>
            <Certainty level={level} />
          </dt>
          <dd>{LEVELS[level].help}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Kind({ kind }: { kind: string }) {
  return <span className="kind">{kind}</span>;
}

/** Text with `code` spans, which is all the markup that answers contain. */
export function Prose({ text }: { text: string }) {
  return (
    <>
      {text.split(/(`[^`]+`)/).map((part, i) =>
        part.length > 2 && part.startsWith("`") && part.endsWith("`") ? <code key={i}>{part.slice(1, -1)}</code> : part,
      )}
    </>
  );
}

export function Problem({ error, retry }: { error: ApiError; retry?: () => void }) {
  return (
    <div className="notice bad" role="alert">
      <p>{error.message}</p>
      {retry && (
        <button type="button" onClick={retry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      {children}
    </div>
  );
}

export function Loading({ label = "Loading" }: { label?: string }) {
  // Quick answers should not flash a spinner, so CSS delays its appearance.
  return (
    <p className="loading" role="status">
      <span className="sweep" aria-hidden="true" />
      {label}
    </p>
  );
}

export function Load<T>({ from, label, children }: { from: Loaded<T>; label?: string; children: (data: T) => ReactNode }) {
  if (from.error) return <Problem error={from.error} retry={from.reload} />;
  if (from.data === null) return from.loading ? <Loading label={label} /> : null;
  return <>{children(from.data)}</>;
}

export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="segmented">
      <legend>{label}</legend>
      {options.map((o) => (
        <label key={o.value}>
          <input type="radio" name={name} checked={o.value === value} onChange={() => onChange(o.value)} />
          <span>{o.label}</span>
        </label>
      ))}
    </fieldset>
  );
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      className="quiet"
      onClick={async () => {
        const ok = await navigator.clipboard.writeText(text).then(
          () => true,
          () => false,
        );
        setState(ok ? "done" : "failed");
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setState("idle"), 2000);
      }}
    >
      <span aria-live="polite">{state === "idle" ? label : state === "done" ? "Copied" : "Copying was blocked"}</span>
    </button>
  );
}

/** A list that starts short and grows on request. */
export function Grow<T>({ items, first = 25, render }: { items: T[]; first?: number; render: (item: T, index: number) => ReactNode }) {
  const [shown, setShown] = useState(first);
  return (
    <>
      {items.slice(0, shown).map(render)}
      {items.length > shown && (
        <li className="grow">
          <button type="button" className="quiet" onClick={() => setShown((n) => n + 100)}>
            Show {Math.min(100, items.length - shown)} more of {items.length.toLocaleString("en")}
          </button>
        </li>
      )}
    </>
  );
}

export const plural = (n: number, noun: string) => `${n.toLocaleString("en")} ${noun}${n === 1 ? "" : "s"}`;
