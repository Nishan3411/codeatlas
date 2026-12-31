"use client";

import { useEffect, useRef, useState } from "react";
import type { editor as Monaco, languages } from "monaco-editor";
import { useColours } from "@/lib/colour";
import type { Mark } from "@/lib/links";
import type { FilePage } from "@/lib/types";
import { LEVELS, Loading } from "./ui";

export interface EditorProps {
  file: FilePage;
  marks: Mark[];
  /** Places that use a definition, by the line of its name. */
  used: Map<number, number>;
  line?: number;
  /** Lines to point out, chosen in the syntax tree. */
  picked?: [number, number] | null;
  large?: boolean;
  onCursor: (line: number, mark: Mark | null) => void;
  onOpen: (mark: Mark, side: boolean) => void;
  onUses: (line: number) => void;
  onClose: () => void;
}

const outline = (file: FilePage): languages.DocumentSymbol[] => {
  const items = new Map(
    file.symbols
      .filter((s) => s.kind !== "module" && s.kind !== "variable")
      .map((s) => {
        const range = { startLineNumber: s.start_line, startColumn: 1, endLineNumber: s.end_line, endColumn: 1000 };
        return [s.id, { parent: s.parent_id, item: { name: s.name, detail: "", kind: 11, tags: [], range, selectionRange: { ...range, startLineNumber: s.name_line, endLineNumber: s.name_line }, children: [] as languages.DocumentSymbol[] } }];
      }),
  );
  const top = [];
  for (const { parent, item } of items.values()) {
    const above = parent === null ? undefined : items.get(parent);
    if (above) above.item.children.push(item);
    else top.push(item);
  }
  return top;
};

/** Monaco, for reading only. Names whose definition is known are underlined: solid, dashed or dotted, by certainty. */
export function Editor(props: EditorProps) {
  const { file, marks, used, line, picked, large } = props;
  const box = useRef<HTMLDivElement>(null);
  const live = useRef(props);
  live.current = props;
  const editor = useRef<Monaco.IStandaloneCodeEditor>(undefined);
  const decor = useRef<Monaco.IEditorDecorationsCollection>(undefined);
  const point = useRef<Monaco.IEditorDecorationsCollection>(undefined);
  const lib = useRef<typeof import("@/lib/monaco")>(undefined);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const colours = useColours();

  useEffect(() => {
    let gone = false;
    const stop: { dispose(): void }[] = [];
    import("@/lib/monaco").then(
      (loaded) => {
        if (gone || !box.current) return;
        const { monaco, language } = loaded;
        lib.current = loaded;
        const model = monaco.editor.createModel(live.current.file.content, language(live.current.file.lang));
        // The headers that stay at the top come from the index, not from the indentation.
        stop.push(monaco.languages.registerDocumentSymbolProvider(language(live.current.file.lang), { provideDocumentSymbols: (m) => (m === model ? outline(live.current.file) : []) }));
        const made = monaco.editor.create(box.current, {
          model,
          theme: "atlas",
          readOnly: true,
          domReadOnly: true,
          tabFocusMode: true, // Tab leaves the editor. Nothing can be typed here anyway.
          ariaLabel: `Source of ${live.current.file.path}`,
          fontFamily: '"JetBrains Mono Variable", ui-monospace, Menlo, monospace',
          fontLigatures: false,
          fontSize: live.current.large ? 15 : 13,
          lineHeight: live.current.large ? 23 : 20,
          minimap: { enabled: false },
          automaticLayout: true,
          scrollBeyondLastLine: false,
          padding: { top: 8, bottom: 24 },
          renderLineHighlight: "line",
          occurrencesHighlight: "off",
          selectionHighlight: false,
          stickyScroll: { enabled: true, maxLineCount: 3, defaultModel: "outlineModel" },
          bracketPairColorization: { enabled: false },
          guides: { indentation: true },
          overviewRulerBorder: false,
          overviewRulerLanes: 1,
          fixedOverflowWidgets: true,
          wordBasedSuggestions: "off",
          links: false,
          scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, alwaysConsumeMouseWheel: false },
        });
        editor.current = made;
        decor.current = made.createDecorationsCollection();
        point.current = made.createDecorationsCollection();
        const at = (p: { lineNumber: number; column: number } | null) => (p ? (live.current.marks.find((m) => m.line === p.lineNumber && p.column - 1 >= m.from && p.column - 1 <= m.to) ?? null) : null);
        const { KeyCode, KeyMod } = monaco;
        const action = (id: string, label: string, order: number, keybindings: number[], run: () => void) =>
          stop.push(made.addAction({ id: `atlas.${id}`, label, keybindings, contextMenuGroupId: "1_atlas", contextMenuOrder: order, run }));
        action("open", "Go to the definition", 1, [KeyCode.F12], () => {
          const mark = at(made.getPosition());
          if (mark) live.current.onOpen(mark, false);
        });
        action("side", "Open the definition to the side", 2, [KeyMod.Alt | KeyCode.F12], () => {
          const mark = at(made.getPosition());
          if (mark) live.current.onOpen(mark, true);
        });
        action("uses", "Callers and uses", 3, [KeyMod.Shift | KeyCode.F12], () => live.current.onUses(made.getPosition()?.lineNumber ?? 1));
        action("close", "Close this file", 4, [KeyMod.Alt | KeyCode.KeyW], () => live.current.onClose());
        stop.push(
          made.onDidChangeCursorPosition((e) => live.current.onCursor(e.position.lineNumber, at(e.position))),
          made.onMouseDown((e) => {
            const target = e.target;
            const { event } = e;
            if (!event.leftButton) return;
            if (target.element?.classList.contains("used-by") && target.position) live.current.onUses(target.position.lineNumber);
            else if (event.metaKey || event.ctrlKey) {
              const mark = at(target.position);
              if (mark) live.current.onOpen(mark, true);
            }
          }),
          model,
          made,
        );
        setReady(true);
      },
      () => setFailed(true),
    );
    return () => {
      gone = true;
      editor.current = undefined;
      // The editor last, after everything that belongs to it.
      stop.forEach((s) => s.dispose());
    };
  }, []);

  useEffect(() => {
    if (ready && colours) lib.current!.paint(colours);
  }, [ready, colours]);
  useEffect(() => {
    editor.current?.updateOptions({ fontSize: large ? 15 : 13, lineHeight: large ? 23 : 20 });
  }, [large]);

  useEffect(() => {
    if (!ready) return;
    const model = editor.current!.getModel()!;
    decor.current!.set([
      ...marks.map((m) => ({
        range: { startLineNumber: m.line, endLineNumber: m.line, startColumn: m.from + 1, endColumn: m.to + 1 },
        options: {
          inlineClassName: `ref ${m.level}`,
          hoverMessage: { value: `**${m.target.kind}** \`${m.target.qualname}\`\n\n\`${m.target.path}:${m.target.name_line}\`\n\n${m.kind}, ${LEVELS[m.level].label}${m.candidates > 1 ? `, one of ${m.candidates} candidates` : ""}` },
        },
      })),
      ...[...used].map(([at, n]) => {
        const column = model.getLineMaxColumn(Math.min(at, model.getLineCount()));
        return { range: { startLineNumber: at, endLineNumber: at, startColumn: column, endColumn: column }, options: { showIfCollapsed: true, after: { content: `  used in ${n} ${n === 1 ? "place" : "places"}`, inlineClassName: "used-by" } } };
      }),
      ...file.flags.map((f) => ({ range: { startLineNumber: f.line, endLineNumber: f.line, startColumn: 1, endColumn: 1 }, options: { isWholeLine: true, className: "flagged-line", hoverMessage: { value: `Looks written to steer an AI tool or to hide text: ${f.kind}` } } })),
    ]);
  }, [ready, marks, used, file.flags]);

  useEffect(() => {
    if (!ready || !line) return;
    const made = editor.current!;
    const at = Math.min(line, made.getModel()!.getLineCount());
    made.setPosition({ lineNumber: at, column: made.getModel()!.getLineFirstNonWhitespaceColumn(at) || 1 });
    made.revealLineInCenter(at);
  }, [ready, line]);
  useEffect(() => {
    if (!ready) return;
    const [from, to] = picked ?? [line, line];
    if (picked) editor.current!.revealLinesInCenterIfOutsideViewport(picked[0], picked[1]);
    point.current!.set(from && to ? [{ range: { startLineNumber: from, endLineNumber: to, startColumn: 1, endColumn: 1 }, options: { isWholeLine: true, className: "marked-line", overviewRuler: { color: "#F5C573", position: 2 } } }] : []);
  }, [ready, picked, line]);

  if (failed) return <p className="hint pad">The editor could not be loaded. Reload the page to try again.</p>;
  return (
    <div className="editor">
      {!ready && <Loading label="Opening the editor" />}
      <div ref={box} />
    </div>
  );
}
