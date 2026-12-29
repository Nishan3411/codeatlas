/**
 * A deliberately small highlighter: comments, strings, numbers and keywords. The syntax tree has its own viewer; here
 * colour only has to make code easier to scan. State carries over line ends for block comments and long strings.
 */
export type Span = { kind: "" | "comment" | "string" | "number" | "keyword"; text: string };

const KEYWORDS: Record<string, Set<string>> = {
  python: words(
    "and as assert async await break class continue def del elif else except finally for from global if import in is lambda None True False nonlocal not or pass raise return try while with yield match case self",
  ),
  js: words(
    "abstract as async await break case catch class const continue default delete do else enum export extends false finally for from function get if implements import in instanceof interface let new null of private protected public readonly return set static super switch this throw true try type typeof undefined var void while yield",
  ),
  go: words(
    "break case chan const continue default defer else fallthrough false for func go goto if import interface iota map nil package range return select struct switch true type var",
  ),
  java: words(
    "abstract boolean break byte case catch char class continue default do double else enum extends false final finally float for if implements import instanceof int interface long new null package private protected public record return sealed short static super switch synchronized this throw throws transient true try var void volatile while",
  ),
};

function words(list: string): Set<string> {
  return new Set(list.split(" "));
}

const family = (lang: string) => (["typescript", "tsx", "javascript", "jsx"].includes(lang) ? "js" : lang);

interface Block {
  end: string;
  kind: "comment" | "string";
}

export function highlight(source: string, lang: string): Span[][] {
  const kind = family(lang);
  const keywords = KEYWORDS[kind] ?? new Set<string>();
  const token =
    kind === "python"
      ? /#.*|[rbfuRBFU]{0,2}(?:"""|''')|[rbfuRBFU]{0,2}(?:"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?)|\b\d[\w.]*|[A-Za-z_]\w*/g
      : /\/\/.*|\/\*|`|"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|\b\d[\w.]*|[A-Za-z_$][\w$]*/g;
  let open: Block | null = null;
  return source.split("\n").map((line) => {
    const spans: Span[] = [];
    const push = (text: string, k: Span["kind"]) => text && spans.push({ kind: k, text });
    let at = 0;
    while (at <= line.length) {
      if (open) {
        const end: number = closing(line, open.end, at);
        if (end < 0) {
          push(line.slice(at), open.kind);
          break;
        }
        push(line.slice(at, end), open.kind);
        at = end;
        open = null;
        continue;
      }
      token.lastIndex = at;
      const match = token.exec(line);
      if (!match) {
        push(line.slice(at), "");
        break;
      }
      push(line.slice(at, match.index), "");
      const text = match[0];
      at = match.index + text.length;
      if (text === "/*") open = { end: "*/", kind: "comment" };
      else if (text === "`") open = { end: "`", kind: "string" };
      else if (/^[a-zA-Z]{0,2}("""|''')$/.test(text)) open = { end: text.slice(-3), kind: "string" };
      if (open) push(text, open.kind);
      else if (text.startsWith("//") || (kind === "python" && text.startsWith("#"))) push(text, "comment");
      else if (/^[rbfuRBFU]{0,2}["']/.test(text)) push(text, "string");
      else if (/^\d/.test(text)) push(text, "number");
      else push(text, keywords.has(text) ? "keyword" : "");
    }
    return spans;
  });
}

/** Index just after the next unescaped terminator, or -1. */
function closing(line: string, end: string, from: number): number {
  for (let i = from; i < line.length; i++) {
    if (line[i] === "\\" && end !== "*/") i++;
    else if (line.startsWith(end, i)) return i + end.length;
  }
  return -1;
}
