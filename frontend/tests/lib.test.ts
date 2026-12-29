import assert from "node:assert/strict";
import { test } from "node:test";
import { highlight } from "../lib/highlight.ts";
import { inline, parseMarkdown } from "../lib/markdown.ts";

const join = (source: string, lang: string) =>
  highlight(source, lang)
    .map((line) => line.map((s) => s.text).join(""))
    .join("\n");

test("highlighting never changes the text", () => {
  const samples: [string, string][] = [
    ['def f(x):\n    """Doc\n    more"""\n    return f"a{x}" # c\n', "python"],
    ["const a = `x\n${b}`; /* c\n d */ let e = 'it\\'s';\n", "typescript"],
    ['s := "unterminated\nnext := 0x1F\n', "go"],
    ["\\", "java"],
    ["", "python"],
  ];
  for (const [source, lang] of samples) assert.equal(join(source, lang), source);
});

test("block comments and long strings span lines", () => {
  const [, second, third] = highlight("/* a\nb\nc */ let x", "typescript");
  assert.deepEqual(second, [{ kind: "comment", text: "b" }]);
  assert.equal(third![0]!.kind, "comment");
  assert.ok(third!.some((s) => s.kind === "keyword" && s.text === "let"));
  assert.equal(highlight('x = """a\n# not a comment\n"""', "python")[1]![0]!.kind, "string");
});

test("comment markers inside strings are strings", () => {
  const spans = highlight('url = "http://x#y"', "python")[0]!;
  assert.ok(!spans.some((s) => s.kind === "comment"));
});

test("markdown: headings, tables with alignment and escaped pipes, fences", () => {
  const blocks = parseMarkdown("# T\n\n| A | B |\n|---|---:|\n| `x\\|y` | 2 |\n\n~~~~python\n# not a heading\n~~~~\n\ntext\nmore\n");
  assert.deepEqual(
    blocks.map((b) => b.kind),
    ["heading", "table", "code", "paragraph"],
  );
  const table = blocks[1]!;
  assert.ok(table.kind === "table");
  assert.deepEqual(table.align, ["left", "right"]);
  assert.deepEqual(table.rows[0]![0], [{ kind: "code", text: "x|y" }]);
});

test("markdown: escapes and entities stay text, HTML and links are not interpreted", () => {
  assert.deepEqual(inline("&lt;img&gt; \\[a\\](javascript:x) \\`b\\`"), [
    { kind: "text", text: "<img> [a](javascript:x) `b`" },
  ]);
  assert.deepEqual(inline("[a](http://evil) <b>"), [{ kind: "text", text: "[a](http://evil) <b>" }]);
});

test("markdown: odd input terminates", () => {
  for (const text of ["|", "```", "- ", "#", "`", "**", "| a |\n|", "\\"]) assert.ok(parseMarkdown(text));
});
