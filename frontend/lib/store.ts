"use client";

import { useCallback, useSyncExternalStore } from "react";

/** What a person arranges stays in this browser. The server has no accounts. */
export interface Prefs {
  theme: "system" | "light" | "dark";
  rail: boolean;
  tree: number;
  dock: number;
  dockOpen: boolean;
  treeOpen: boolean;
  size: "normal" | "large";
  steps: boolean;
}
export interface Asked {
  repo: string;
  q: string;
  at: number;
}
export interface SavedList {
  name: string;
  query: string;
}
const START = {
  prefs: { theme: "dark", rail: true, tree: 260, dock: 380, dockOpen: true, treeOpen: true, size: "normal", steps: true } as Prefs,
  /** Open files of each repository, by its id. */
  tabs: {} as Record<string, string[]>,
  asked: [] as Asked[],
  lists: [] as SavedList[],
  /** First steps that were taken. */
  done: [] as string[],
};
type Key = keyof typeof START;
const PREFIX = "codeatlas-";

const memory = new Map<Key, unknown>();
const ears = new Set<() => void>();

export function peek<K extends Key>(key: K): (typeof START)[K] {
  if (!memory.has(key)) {
    let value: unknown = START[key];
    try {
      const raw = localStorage.getItem(PREFIX + key);
      if (raw) value = key === "prefs" ? { ...START.prefs, ...JSON.parse(raw) } : JSON.parse(raw);
    } catch {
      // Unreadable or blocked: start with the defaults.
    }
    memory.set(key, value);
  }
  return memory.get(key) as (typeof START)[K];
}

export function put<K extends Key>(key: K, value: (typeof START)[K]) {
  memory.set(key, value);
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Private mode or no space: it lasts until the page closes.
  }
  ears.forEach((hear) => hear());
}

const listen = (hear: () => void) => {
  const other = (event: StorageEvent) => {
    if (event.key?.startsWith(PREFIX)) {
      memory.delete(event.key.slice(PREFIX.length) as Key);
      hear();
    }
  };
  ears.add(hear);
  addEventListener("storage", other);
  return () => {
    ears.delete(hear);
    removeEventListener("storage", other);
  };
};

export function useStored<K extends Key>(key: K): [(typeof START)[K], (next: (typeof START)[K]) => void] {
  const value = useSyncExternalStore(
    listen,
    () => peek(key),
    () => START[key],
  );
  return [value, useCallback((next) => put(key, next), [key])];
}

export const setPrefs = (change: Partial<Prefs>) => put("prefs", { ...peek("prefs"), ...change });

export function forgetEverything() {
  for (const key of Object.keys(START) as Key[]) {
    memory.delete(key);
    try {
      localStorage.removeItem(PREFIX + key);
    } catch {
      // Nothing was stored then.
    }
  }
  ears.forEach((hear) => hear());
}

export const tick = (step: string) => {
  if (!peek("done").includes(step)) put("done", [...peek("done"), step]);
};

export function save(name: string, text: string, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function csv(rows: (string | number)[][]): string {
  // A cell that starts like a formula would run in a spreadsheet, and names here come from foreign code.
  const cell = (v: string | number) => {
    const text = typeof v === "string" && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v);
    return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return rows.map((row) => row.map(cell).join(",")).join("\n") + "\n";
}
