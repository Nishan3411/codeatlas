import * as monaco from "monaco-editor/editor/editor.api.js";
import "monaco-editor/features/bracketMatching/register.js";
import "monaco-editor/features/clipboard/register.js";
import "monaco-editor/features/codicon/register.js";
import "monaco-editor/features/contextmenu/register.js";
import "monaco-editor/features/find/register.js";
import "monaco-editor/features/folding/register.js";
import "monaco-editor/features/gotoLine/register.js";
import "monaco-editor/features/hover/register.js";
import "monaco-editor/features/lineSelection/register.js";
import "monaco-editor/features/stickyScroll/register.js";
import "monaco-editor/features/wordOperations/register.js";
import "monaco-editor/languages/definitions/go/register.js";
import "monaco-editor/languages/definitions/java/register.js";
import "monaco-editor/languages/definitions/javascript/register.js";
import "monaco-editor/languages/definitions/python/register.js";
import "monaco-editor/languages/definitions/typescript/register.js";
import type { Colours } from "./colour";

export { monaco };

const LANGUAGE: Record<string, string> = { tsx: "typescript", jsx: "javascript" };
export const language = (lang: string) => LANGUAGE[lang] ?? lang;

export function paint(c: Colours) {
  const plain = (hex: string) => hex.slice(1);
  monaco.editor.defineTheme("atlas", {
    base: c.dark ? "vs-dark" : "vs",
    inherit: true,
    rules: [
      { token: "", foreground: plain(c.ink) },
      { token: "comment", foreground: plain(c["c-comment"]) },
      { token: "string", foreground: plain(c["c-string"]) },
      { token: "string.escape", foreground: plain(c["c-number"]) },
      { token: "number", foreground: plain(c["c-number"]) },
      { token: "keyword", foreground: plain(c["c-keyword"]) },
      { token: "tag", foreground: plain(c.gold) },
      { token: "type", foreground: plain(c.ink) },
      { token: "delimiter", foreground: plain(c["ink-2"]) },
    ],
    colors: {
      "editor.background": c.editor,
      "editor.foreground": c.ink,
      "editorLineNumber.foreground": c["c-comment"],
      "editorLineNumber.activeForeground": c.ink,
      "editor.lineHighlightBackground": c.panel,
      "editor.lineHighlightBorder": "#00000000",
      "editor.selectionBackground": c.dark ? "#24508c" : "#b9d3f7",
      "editorCursor.foreground": c.gold,
      "editorIndentGuide.background1": c.line,
      "editorWidget.background": c.raised,
      "editorWidget.border": c["line-strong"],
      "editorHoverWidget.background": c.raised,
      "editorHoverWidget.border": c["line-strong"],
      "editorStickyScroll.background": c.editor,
      "editorStickyScroll.border": c.line,
      "editorStickyScrollHover.background": c.panel,
      "editorBracketMatch.background": c["blue-soft"],
      "editorBracketMatch.border": c.blue,
      "editorGutter.background": c.editor,
      ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`editorBracketHighlight.foreground${n}`, c["ink-2"]])),
      "menu.background": c.raised,
      "menu.foreground": c.ink,
      "menu.selectionBackground": c["blue-soft"],
      "menu.selectionForeground": c.ink,
      "menu.border": c["line-strong"],
      "scrollbarSlider.background": `${c["line-strong"]}55`,
      "scrollbarSlider.hoverBackground": `${c["line-strong"]}99`,
      "scrollbarSlider.activeBackground": `${c["line-strong"]}cc`,
      "input.background": c.editor,
      "input.foreground": c.ink,
      "input.border": c["line-strong"],
      "focusBorder": c.blue,
    },
  });
  monaco.editor.setTheme("atlas");
}
