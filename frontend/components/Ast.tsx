"use client";

import { useState } from "react";
import { api, query, useApi } from "@/lib/api";
import type { AstNode } from "@/lib/types";
import { Load } from "./ui";

/** The concrete syntax tree. Deeper levels are fetched when a node is opened. */
export function Ast({ base, path, onPick }: { base: string; path: string; onPick: (from: number, to: number) => void }) {
  const tree = useApi<AstNode>(`${base}/ast${query({ path, depth: 3 })}`);
  return (
    <Load from={tree}>
      {(root) => (
        <ul className="ast">
          <Node node={root} base={base} path={path} onPick={onPick} open />
        </ul>
      )}
    </Load>
  );
}

function Node({ node, base, path, onPick, open = false }: { node: AstNode; base: string; path: string; onPick: (from: number, to: number) => void; open?: boolean }) {
  const [expanded, setExpanded] = useState(open);
  const [children, setChildren] = useState(node.more ? null : node.children);
  const [problem, setProblem] = useState<string | null>(null);
  const leaf = node.text !== undefined;
  const label = (
    <>
      {node.field && <span className="ast-field">{node.field}: </span>}
      <span className={node.error ? "ast-type warn" : "ast-type"}>{node.type}</span>
      {leaf && <code>{node.text}</code>}
      <span className="ast-at">
        {node.start[0]}:{node.start[1]}
      </span>
    </>
  );
  const pick = () => onPick(node.start[0], node.end[0]);
  if (leaf) {
    return (
      <li>
        <button type="button" className="ast-node" onClick={pick}>
          {label}
        </button>
      </li>
    );
  }
  return (
    <li>
      <button
        type="button"
        className="ast-node branch"
        aria-expanded={expanded}
        onClick={() => {
          pick();
          setExpanded(!expanded);
          if (children === null && !expanded) {
            const [start, end] = node.bytes;
            api<AstNode>(`${base}/ast${query({ path, start, end, depth: 3 })}`).then(
              (n) => (setChildren(n.children), setProblem(null)),
              (e) => setProblem(e.message),
            );
          }
        }}
      >
        {label}
      </button>
      {expanded && problem && <p className="warn">{problem}</p>}
      {expanded && children && (
        <ul>
          {children.map((c) => (
            <Node key={`${c.bytes[0]}-${c.bytes[1]}-${c.type}`} node={c} base={base} path={path} onPick={onPick} />
          ))}
        </ul>
      )}
    </li>
  );
}
