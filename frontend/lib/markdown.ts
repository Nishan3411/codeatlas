/**
 * Parser for the Markdown that the backend generates: headings, paragraphs, tables, fences, inline code, bold and
 * backslash escapes. There is no HTML, link or image support, so text from a repository cannot turn into any.
 */
export type Inline = { kind: "text" | "code" | "strong"; text: string };
export type Block =
  | { kind: "heading"; level: number; content: Inline[] }
  | { kind: "paragraph"; content: Inline[] }
  | { kind: "list"; items: Inline[][] }
  | { kind: "code"; lang: string; text: string }
  | { kind: "table"; align: ("left" | "right")[]; head: Inline[][]; rows: Inline[][][] };

export function parseMarkdown(source: string): Block[] {
  const lines = source.split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const fence = /^(`{3,}|~{3,})(\w*)$/.exec(line);
    if (fence) {
      const body: string[] = [];
      for (i++; i < lines.length && lines[i] !== fence[1]; i++) body.push(lines[i]!);
      i++;
      blocks.push({ kind: "code", lang: fence[2]!, text: body.join("\n") });
      continue;
    }
    const heading = /^(#{1,6}) (.*)$/.exec(line);
    if (heading) {
      blocks.push({ kind: "heading", level: heading[1]!.length, content: inline(heading[2]!) });
      i++;
      continue;
    }
    if (line.startsWith("|") && /^\|[\s:|-]+\|$/.test(lines[i + 1] ?? "")) {
      const align = cells(lines[i + 1]!).map((c) => (c.endsWith(":") ? "right" : "left") as "left" | "right");
      const head = cells(line).map(inline);
      const rows: Inline[][][] = [];
      for (i += 2; i < lines.length && lines[i]!.startsWith("|"); i++) rows.push(cells(lines[i]!).map(inline));
      blocks.push({ kind: "table", align, head, rows });
      continue;
    }
    if (line.startsWith("- ")) {
      const items: Inline[][] = [];
      for (; i < lines.length && lines[i]!.startsWith("- "); i++) items.push(inline(lines[i]!.slice(2)));
      blocks.push({ kind: "list", items });
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const text: string[] = [];
    for (; i < lines.length && lines[i]!.trim() && !/^(#{1,6} |\||`{3}|~{3}|- )/.test(lines[i]!); i++) text.push(lines[i]!);
    if (!text.length) text.push(lines[i++]!);
    blocks.push({ kind: "paragraph", content: inline(text.join("\n")) });
  }
  return blocks;
}

function cells(row: string): string[] {
  return row
    .slice(1, -1)
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replaceAll("\\|", "|"));
}

export function inline(text: string): Inline[] {
  const out: Inline[] = [];
  let plain = "";
  const flush = () => {
    if (plain) out.push({ kind: "text", text: plain });
    plain = "";
  };
  for (let i = 0; i < text.length; ) {
    if (text[i] === "\\" && /[\\`*_[\]|#!]/.test(text[i + 1] ?? "")) {
      plain += text[i + 1];
      i += 2;
      continue;
    }
    const ticks = /^`+/.exec(text.slice(i))?.[0];
    if (ticks) {
      const end = new RegExp(`(?<!\`)${ticks}(?!\`)`).exec(text.slice(i + ticks.length));
      if (end) {
        flush();
        const body = text.slice(i + ticks.length, i + ticks.length + end.index);
        out.push({ kind: "code", text: ticks.length > 1 || /^ .*` $|^ `/.test(body) ? body.replace(/^ (.*) $/, "$1") : body });
        i += ticks.length * 2 + end.index;
        continue;
      }
    }
    const strong = /^\*\*(.+?)\*\*/.exec(text.slice(i));
    if (strong) {
      flush();
      out.push({ kind: "strong", text: strong[1]! });
      i += strong[0].length;
      continue;
    }
    const entity = /^&(amp|lt|gt);/.exec(text.slice(i));
    if (entity) {
      plain += { amp: "&", lt: "<", gt: ">" }[entity[1] as "amp" | "lt" | "gt"];
      i += entity[0].length;
      continue;
    }
    plain += text[i++];
  }
  flush();
  return out;
}
