"use client";

import { createContext, useContext, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { ApiError, Loaded } from "@/lib/api";
import type { Confidence } from "@/lib/types";
import { Icon } from "./icons";

export const LEVELS: Record<Confidence, { label: string; help: string }> = {
  exact: { label: "exact", help: "The definition is visible from the reference: same file, class or package." },
  import: { label: "import", help: "Followed through imports, or through the declared or constructed type of the receiver." },
  name: { label: "name only", help: "A guess: the type of the receiver is unknown and only the method name matches. In a check of 48 such guesses, 20 were right." },
};

/** Certainty is drawn as a line: solid, dashed, dotted. Colour is never the only sign. The editor underlines names the same way. */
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

const SHORT: Record<string, string> = { function: "fn", method: "me", class: "cl", interface: "if", enum: "en", type: "ty", object: "ob", variable: "va", module: "fi", file: "fi" };
export function Kind({ kind, short }: { kind: string; short?: boolean }) {
  const name = kind === "module" ? "file" : kind;
  return (
    <span className={`kind k-${kind}`} title={short ? name : undefined}>
      {short ? (
        <>
          <span aria-hidden="true">{SHORT[kind] ?? kind.slice(0, 2)}</span>
          <span className="sr-only">{name}</span>
        </>
      ) : (
        name
      )}
    </span>
  );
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

/** Comments are wrapped for a source file. Join the lines of a paragraph, but keep lists, fields and indented parts. */
export function reflow(text: string): string {
  return text
    .split(/\n\s*\n/)
    .map((part) => part.replace(/\n(?![\s:@*\-.•\d]|>>>)/g, " "))
    .join("\n\n");
}

export function Head({ title, children, actions }: { title: ReactNode; children?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        {children && <div className="lead">{children}</div>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </header>
  );
}

export function Problem({ error, retry }: { error: Pick<ApiError, "message">; retry?: () => void }) {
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
  // Quick answers should not flash an indicator, so CSS delays its appearance.
  return (
    <p className="loading" role="status">
      <i aria-hidden="true" />
      {label}
    </p>
  );
}

export function Load<T>({ from, label, children }: { from: Loaded<T>; label?: string; children: (data: T) => ReactNode }) {
  if (from.error) return <Problem error={from.error} retry={from.reload} />;
  if (from.data === null) return from.loading ? <Loading label={label} /> : null;
  return <>{children(from.data)}</>;
}

export function Segmented<T extends string>({ label, options, value, onChange, hide }: { label: string; options: { value: T; label: string }[]; value: T; onChange: (value: T) => void; hide?: boolean }) {
  const name = useId();
  return (
    <fieldset className="segmented">
      <legend className={hide ? "sr-only" : undefined}>{label}</legend>
      <div>
        {options.map((o) => (
          <label key={o.value}>
            <input type="radio" name={name} checked={o.value === value} onChange={() => onChange(o.value)} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Tabs<T extends string>({ label, value, tabs, onChange, children, after }: { label: string; value: T; tabs: [T, string][]; onChange: (v: T) => void; children: ReactNode; after?: ReactNode }) {
  const id = useId();
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = (tabs.findIndex(([v]) => v === value) + step + tabs.length) % tabs.length;
    onChange(tabs[next]![0]);
    (e.currentTarget.children[next] as HTMLElement).focus();
  };
  return (
    <>
      <div className="tabs">
        <div role="tablist" aria-label={label} onKeyDown={key}>
          {tabs.map(([v, name]) => (
            <button type="button" role="tab" key={v} id={`${id}-${v}`} aria-controls={`${id}-panel`} aria-selected={v === value} tabIndex={v === value ? 0 : -1} onClick={() => onChange(v)}>
              {name}
            </button>
          ))}
        </div>
        {after}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${value}`} className="tab-panel" tabIndex={0}>
        {children}
      </div>
    </>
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

export function Dialog({ title, onClose, children, className }: { title: string; onClose: () => void; children: ReactNode; className?: string }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = box.current!;
    const from = document.activeElement as HTMLElement | null;
    dialog.showModal();
    return () => {
      dialog.close();
      from?.focus?.();
    };
  }, []);
  return (
    <dialog
      ref={box}
      className={className}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === box.current) onClose();
      }}
    >
      <div>
        <header>
          <h2>{title}</h2>
          <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function Confirm({ title, yes, onYes, onClose, children }: { title: string; yes: string; onYes: () => void; onClose: () => void; children: ReactNode }) {
  return (
    <Dialog title={title} onClose={onClose}>
      <p>{children}</p>
      <div className="actions">
        <button
          type="button"
          className="danger"
          onClick={() => {
            onYes();
            onClose();
          }}
        >
          {yes}
        </button>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Dialog>
  );
}

export type MenuItem = [name: string, run: () => void];
/** Opens at a button, or where somebody pressed the right mouse button. Works with the arrow keys. */
export function MenuList({ at, items, label, onClose }: { at: { x: number; y: number }; items: MenuItem[]; label: string; onClose: () => void }) {
  const list = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const from = document.activeElement as HTMLElement | null;
    (list.current?.firstElementChild as HTMLElement)?.focus();
    const away = (e: Event) => {
      if (!list.current?.contains(e.target as Node)) close.current();
    };
    addEventListener("pointerdown", away);
    addEventListener("scroll", away, true);
    addEventListener("resize", away);
    return () => {
      removeEventListener("pointerdown", away);
      removeEventListener("scroll", away, true);
      removeEventListener("resize", away);
      from?.focus?.({ preventScroll: true });
    };
  }, []);
  const key = (e: KeyboardEvent) => {
    const all = [...(list.current?.children ?? [])] as HTMLElement[];
    const i = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") all[(i + 1) % all.length]?.focus();
    else if (e.key === "ArrowUp") all[(i - 1 + all.length) % all.length]?.focus();
    else if (e.key === "Escape" || e.key === "Tab") onClose();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const place = { left: Math.max(8, Math.min(at.x, innerWidth - 248)), top: Math.max(8, Math.min(at.y, innerHeight - 36 * items.length - 20)) };
  return (
    <div role="menu" aria-label={label} className="menu" ref={list} style={place} onKeyDown={key}>
      {items.map(([name, run]) => (
        <button
          type="button"
          role="menuitem"
          key={name}
          onClick={() => {
            onClose();
            run();
          }}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

export function MenuButton({ label, items }: { label: string; items: MenuItem[] }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <button
        type="button"
        className="icon-button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={!!at}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt({ x: r.right - 240, y: r.bottom + 4 });
        }}
      >
        <Icon name="dots" />
      </button>
      {at && <MenuList at={at} items={items} label={label} onClose={() => setAt(null)} />}
    </>
  );
}

/** A line between two panes that can be dragged or moved with the arrow keys. */
export function Handle({ label, value, min, max, onChange, reverse }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void; reverse?: boolean }) {
  const start = useRef({ x: 0, value: 0 });
  const set = (v: number) => onChange(Math.max(min, Math.min(max, Math.round(v))));
  const sign = reverse ? -1 : 1;
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      className="handle"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, value };
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) set(start.current.value + sign * (e.clientX - start.current.x));
      }}
      onKeyDown={(e) => {
        const step = { ArrowLeft: -20, ArrowRight: 20 }[e.key];
        if (!step) return;
        e.preventDefault();
        set(value + sign * step);
      }}
    />
  );
}

export interface Say {
  (text: string, action?: { name: string; run: () => void }): void;
}
export const SayContext = createContext<Say>(() => {});
export const useSay = () => useContext(SayContext);

export const plural = (n: number, noun: string) => `${n.toLocaleString("en")} ${noun}${n === 1 ? "" : "s"}`;
export const day = (seconds: number) => new Date(seconds * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
export const moment = (seconds: number) => new Date(seconds * 1000).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
