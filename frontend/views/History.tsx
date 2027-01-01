"use client";

import { useMemo, useState } from "react";
import type { ViewProps } from "@/components/Shell";
import { day, Empty, Grow, Head, Load, plural, Tabs, useSay } from "@/components/ui";
import { api, query, useApi } from "@/lib/api";
import { FileLink, To, useNav } from "@/lib/nav";
import type { Commit, History } from "@/lib/types";

type Part = "commits" | "files";
const CHANGE: Record<string, string> = { A: "added", M: "changed", D: "deleted", T: "type changed" };

export function HistoryView({ base, repo }: ViewProps) {
  const nav = useNav();
  const say = useSay();
  const path = nav.get("path");
  const part: Part = nav.get("part") === "files" ? "files" : "commits";
  const page = useApi<History>(`${base}/history${query({ path })}`);
  return (
    <div className="history">
      <Head
        title="History"
        actions={
          path && (
            <To place={{ view: "history" }} className="button">
              All files
            </To>
          )
        }
      >
        {path ? (
          <>
            Commits that touched <FileLink path={path} />
          </>
        ) : (
          "Recent commits, and how they relate to the structure of the code."
        )}
      </Head>
      <Load from={page}>
        {(data) =>
          data.commits.length === 0 ? (
            path && data.recorded ? (
              <Empty title="No recent commit touched this file">
                <p>Only the latest commits are read, so an old and stable file has none.</p>
              </Empty>
            ) : (
              <Empty title={data.recorded ? "There is no history to show" : "The history was not read yet"}>
                <p>{data.recorded ? "This source is no git repository, or its host did not hand out older commits." : "This index is from an earlier version of CodeAtlas. Reading the repository again adds the latest commits. Files that did not change are not parsed again."}</p>
                <button type="button" className="primary" onClick={() => api(`/api/repos/${repo.id}/reindex`, { method: "POST" }).then(() => say(`Reading ${repo.name} again.`), (e) => say(e.message))}>
                  Read it again
                </button>
              </Empty>
            )
          ) : path ? (
            <>
              <Weeks commits={data.commits} />
              <Commits commits={data.commits} />
            </>
          ) : (
            <>
              <Weeks commits={data.commits} />
              <Tabs<Part>
                label="Order"
                value={part}
                onChange={(v) => nav.replace({ view: "history", part: v === "files" ? v : null })}
                tabs={[
                  ["commits", "Commits"],
                  ["files", "Files that change and matter"],
                ]}
              >
                {part === "commits" ? <Commits commits={data.commits} /> : <Hot files={data.files} commits={data.commits.length} />}
              </Tabs>
            </>
          )
        }
      </Load>
    </div>
  );
}

/** Commits in equal spans of time. The span is chosen so that about sixty bars fit. */
function Weeks({ commits }: { commits: Commit[] }) {
  const [over, setOver] = useState<number | null>(null);
  const { bars, span } = useMemo(() => {
    const [last, first] = [commits[0]!.at, commits.at(-1)!.at];
    const span = [1, 7, 14, 30, 91].map((d) => d * 86400).find((s) => (last - first) / s < 60) ?? 365 * 86400;
    const bars = Array.from({ length: Math.floor((last - first) / span) + 1 }, (_, i) => ({ from: first + i * span, n: 0 }));
    for (const c of commits) bars[Math.min(bars.length - 1, Math.floor((c.at - first) / span))]!.n++;
    return { bars, span };
  }, [commits]);
  const most = Math.max(...bars.map((b) => b.n));
  const names: Record<number, string> = { 1: "day", 7: "week", 14: "two weeks", 30: "month", 91: "quarter" };
  const unit = names[span / 86400] ?? "year";
  const on = over === null ? null : bars[over]!;
  return (
    <figure className="weeks">
      <svg viewBox={`0 0 ${bars.length * 10} 60`} preserveAspectRatio="none" role="img" aria-label={`Commits per ${unit}, at most ${most}. The list below has every commit.`} onPointerLeave={() => setOver(null)}>
        {bars.map((b, i) => (
          <g key={b.from} onPointerEnter={() => setOver(i)}>
            <rect x={i * 10} y="0" width="10" height="60" fill="transparent" />
            <rect x={i * 10 + 1.5} y={60 - (b.n / most) * 58} width="7" height={(b.n / most) * 58} className={over === i ? "bar on" : "bar"} />
          </g>
        ))}
      </svg>
      <figcaption>
        <span>{day(bars[0]!.from)}</span>
        <span>{on ? `${plural(on.n, "commit")} from ${day(on.from)}` : `${plural(commits.length, "commit")}, by ${unit}`}</span>
        <span>{day(commits[0]!.at)}</span>
      </figcaption>
    </figure>
  );
}

function Commits({ commits }: { commits: Commit[] }) {
  return (
    <ol className="commits">
      <Grow
        items={commits}
        first={40}
        render={(c) => (
          <li key={c.sha}>
            <details>
              <summary>
                <span className="mono">{c.sha.slice(0, 8)}</span>
                <b>{c.subject || "(no message)"}</b>
                <span className="hint">
                  {c.author}, {day(c.at)}, {plural(c.files.length + c.more, "file")}
                </span>
              </summary>
              <ul className="refs">
                {c.files.slice(0, 60).map((f) => (
                  <li key={f.path}>
                    <span className="relation">{CHANGE[f.change] ?? f.change}</span>
                    <span className="mono path-link">{f.path}</span>
                    {/\.(py|pyi|jsx?|tsx?|[cm]js|go|java)$/.test(f.path) && f.change !== "D" && <To place={{ view: "impact", path: f.path }}>impact</To>}
                  </li>
                ))}
                {c.files.length + c.more > 60 && <li className="hint">and {c.files.length + c.more - 60} more</li>}
              </ul>
            </details>
          </li>
        )}
      />
    </ol>
  );
}

const [W, H, PAD] = [760, 380, 48];
/** Often changed and needed by many: the files where a mistake is both likely and costly. */
function Hot({ files, commits }: { files: History["files"]; commits: number }) {
  const nav = useNav();
  const [over, setOver] = useState<string | null>(null);
  const code = files.filter((f) => !f.is_test);
  const [mx, my] = [Math.max(1, ...code.map((f) => f.commits)), Math.max(1, ...code.map((f) => f.used_by))];
  const x = (n: number) => PAD + (Math.sqrt(n) / Math.sqrt(mx)) * (W - PAD - 24);
  const y = (n: number) => H - PAD - (Math.sqrt(n) / Math.sqrt(my)) * (H - PAD - 24);
  const ranked = [...code].sort((a, b) => b.commits * b.used_by - a.commits * a.used_by);
  const top = new Set(ranked.slice(0, 5).map((f) => f.path));
  // Two names on one spot: move the lower one down.
  const labels = (over ? code.filter((f) => f.path === over) : ranked.slice(0, 5)).map((f) => ({ f, x: x(f.commits), y: y(f.used_by) + 4 })).sort((a, b) => a.y - b.y);
  labels.forEach((l, i) => {
    for (const o of labels.slice(0, i)) if (Math.abs(o.x - l.x) < 230 && l.y - o.y < 17) l.y = o.y + 17;
  });
  const ticks = (most: number) => [...new Set([1, 5, 10, 25, 50, 100, 200, 400].filter((t) => t < most * 0.92).concat(most))];
  return (
    <div className="hot">
      <figure>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Files by number of commits and number of files that need them. The table has the same values.">
          {ticks(mx).map((t) => (
            <g key={`x${t}`}>
              <line x1={x(t)} x2={x(t)} y1={16} y2={H - PAD} className="grid-line" />
              <text x={x(t)} y={H - PAD + 18} textAnchor="middle">{t}</text>
            </g>
          ))}
          {ticks(my).map((t) => (
            <g key={`y${t}`}>
              <line x1={PAD} x2={W - 24} y1={y(t)} y2={y(t)} className="grid-line" />
              <text x={PAD - 8} y={y(t) + 4} textAnchor="end">{t}</text>
            </g>
          ))}
          <text x={W - 24} y={H - 8} textAnchor="end" className="axis">commits, of the last {commits}</text>
          <text x={PAD} y={10} className="axis">files that need it</text>
          {code.map((f) => (
            <circle key={f.path} cx={x(f.commits)} cy={y(f.used_by)} r={f.path === over ? 7 : 4.5} className={top.has(f.path) ? "hot-dot top" : "hot-dot"} onPointerEnter={() => setOver(f.path)} onPointerLeave={() => setOver(null)} onClick={() => nav.go({ view: "files", path: f.path })} />
          ))}
          {labels.map(({ f, x, y }) => {
            const right = x + 7.4 * (over ? f.path : f.path.split("/").slice(-2).join("/")).length > W;
            return (
              <text key={f.path} x={x + (right ? -10 : 10)} y={y} textAnchor={right ? "end" : "start"} className="hot-name">
                {over ? f.path : f.path.split("/").slice(-2).join("/")}
              </text>
            );
          })}
        </svg>
        <figcaption className="hint">Both axes are stretched at the low end. Test files are left out.</figcaption>
      </figure>
      <div className="table-wrap" tabIndex={0} role="group" aria-label="Files by commits and dependents">
        <table>
          <thead>
            <tr>
              <th scope="col">File</th>
              <th scope="col" className="right">Commits</th>
              <th scope="col" className="right">Needed by</th>
              <th scope="col" className="wide">Last change</th>
              <th scope="col"><span className="sr-only">Impact</span></th>
            </tr>
          </thead>
          <tbody>
            {ranked.slice(0, 20).map((f) => (
              <tr key={f.path}>
                <td><FileLink path={f.path} /></td>
                <td className="right">{f.commits}</td>
                <td className="right">{plural(f.used_by, "file")}</td>
                <td className="wide">{day(f.last)}</td>
                <td className="right"><To place={{ view: "impact", path: f.path }} aria-label={`Impact of ${f.path}`}>impact</To></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
