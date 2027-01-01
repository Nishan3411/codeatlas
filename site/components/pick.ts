import answers from "~/data/answers.json";
import type { Answer } from "@/lib/types";

/** What the local engine said about Redash, recorded by scripts/data.py. */
export type Recorded = Pick<Answer, "question" | "sections" | "notes" | "took_ms"> & { excerpts: Record<string, [number, string]> };
export const recorded = answers as unknown as Recorded[];
export const files = (a: Recorded) => [...new Set(a.sections.flatMap((s) => s.statements.flatMap((x) => x.citations.map((c) => c.path))))];

const EMPTY = new Set("a an the is are was do does did i in on of to at it and or where what how who which redash code function file used".split(" "));
const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !EMPTY.has(w))
    .map((w) => w.replace(/(ed|ing|s)$/, ""));

/** The recorded question that shares the most words with a text, or null. */
export function closest(text: string): number | null {
  const own = words(text);
  if (!own.length) return null;
  const scores = recorded.map((r) => {
    const other = words(r.question);
    return own.filter((w) => other.includes(w)).length / Math.min(own.length, other.length);
  });
  const best = scores.indexOf(Math.max(...scores));
  return scores[best]! >= 0.5 ? best : null;
}

/** The first screen and the section below it share one question. */
const CHOOSE = "atlas:choose";
export const choose = (text: string) => {
  dispatchEvent(new CustomEvent(CHOOSE, { detail: text }));
  document.getElementById("ask")?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
};
export const onChoose = (run: (text: string) => void) => {
  const listen = (e: Event) => run((e as CustomEvent<string>).detail);
  addEventListener(CHOOSE, listen);
  return () => removeEventListener(CHOOSE, listen);
};
