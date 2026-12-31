"use client";

import { useMemo } from "react";
import { parseMarkdown, type Inline } from "@/lib/markdown";
import { FileLink } from "@/lib/nav";
import { CopyButton } from "./ui";

const LOCATION = /^((?:[\w@.()[\]-]+\/)*[\w@.()[\]-]+\.(?:py|pyi|jsx?|tsx?|mjs|cjs|go|java)):(\d+)$/;

function Text({ parts }: { parts: Inline[] }) {
  return (
    <>
      {parts.map((p, i) => {
        if (p.kind === "strong") return <strong key={i}>{p.text}</strong>;
        if (p.kind === "text") return p.text;
        const at = LOCATION.exec(p.text);
        return at ? <FileLink key={i} path={at[1]!} line={Number(at[2])} /> : <code key={i}>{p.text}</code>;
      })}
    </>
  );
}

export function Markdown({ source }: { source: string }) {
  const blocks = useMemo(() => parseMarkdown(source), [source]);
  return (
    <div className="markdown">
      {blocks.map((b, i) => {
        if (b.kind === "heading") {
          const Tag = `h${Math.min(6, b.level + 1)}` as "h2";
          return (
            <Tag key={i}>
              <Text parts={b.content} />
            </Tag>
          );
        }
        if (b.kind === "paragraph") {
          return (
            <p key={i}>
              <Text parts={b.content} />
            </p>
          );
        }
        if (b.kind === "list") {
          return (
            <ul key={i}>
              {b.items.map((item, j) => (
                <li key={j}>
                  <Text parts={item} />
                </li>
              ))}
            </ul>
          );
        }
        if (b.kind === "code") {
          const pre = <pre tabIndex={0}>{b.text}</pre>;
          if (b.lang !== "mermaid") return <div key={i}>{pre}</div>;
          return (
            <details key={i} className="diagram-source">
              <summary>Mermaid source of the component diagram (drawn on the Architecture page)</summary>
              <CopyButton text={b.text} />
              {pre}
            </details>
          );
        }
        return (
          <div key={i} className="table-wrap" tabIndex={0} role="group" aria-label="Table">
            <table>
              <thead>
                <tr>
                  {b.head.map((c, j) => (
                    <th key={j} className={b.align[j]} scope="col">
                      <Text parts={c} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((row, j) => (
                  <tr key={j}>
                    {row.map((c, k) => (
                      <td key={k} className={b.align[k]}>
                        <Text parts={c} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}
