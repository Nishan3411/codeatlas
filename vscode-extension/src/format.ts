/** Text shown to the user. No dependency on `vscode`. */

import type { AffectedFile, Confidence, Edge, Impact, SymbolPage } from "./client";

export const CERTAINTY: Record<Confidence, string> = {
  exact: "exact",
  import: "through imports or types",
  name: "guess, same name only",
};

/** Text from a repository must not become markup in the preview, least of all an image that loads from the network. */
export function plain(text: string): string {
  return text.replace(/[\\`*_{}[\]()#+\-.!|<>~&]/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function fenced(code: string, language: string): string {
  const longest = Math.max(2, ...[...code.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${language.replace(/\W/g, "")}\n${code}\n${fence}`;
}

const LIMIT = 40;

function references(edges: Edge[], end: "src" | "dst"): string {
  const lines = edges.slice(0, LIMIT).map((e) => {
    const other = e[end];
    return `- **${plain(other.qualname)}** ${plain(e.kind)}, ${plain(`${e.path}:${e.lines[0]}`)} (${CERTAINTY[e.confidence]})`;
  });
  if (edges.length > LIMIT) lines.push(`- and ${edges.length - LIMIT} more`);
  return lines.join("\n");
}

export function explanation(s: SymbolPage): string {
  const parts = [
    `# ${plain(s.qualname)}`,
    `${plain(s.kind)} in ${plain(`${s.path}:${s.name_line}`)}`,
    s.doc
      ? s.doc.split(/\r?\n/).map((l) => `> ${plain(l)}`).join("\n")
      : "It has no doc comment.",
    `## Used by ${s.incoming.length}`,
    references(s.incoming, "src") || "No reference to it was found in this repository.",
    `## Uses ${s.outgoing.length}`,
    references(s.outgoing, "dst") || "Nothing from this repository.",
    "## Source",
    fenced(s.source, s.lang),
  ];
  if (s.source_truncated) parts.push("The source is cut off here.");
  return parts.join("\n\n") + "\n";
}

export function impactSummary(impact: Impact): string {
  const { files, test_files, dependents, truncated } = impact.summary;
  if (!dependents) return "Nothing that depends on it was found";
  const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return `${count(files, "source file")}, ${count(test_files, "test file")}, ${count(dependents, "dependent")}${truncated ? ", cut off" : ""}`;
}

export function affectedDetail(file: AffectedFile): string {
  const steps = file.depth === 1 ? "directly" : `${file.depth} steps away`;
  return `${steps}, ${CERTAINTY[file.confidence]}`;
}
