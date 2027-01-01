"use client";

import { useState } from "react";
import { Markdown } from "@/components/Markdown";
import type { ViewProps } from "@/components/Shell";
import { CopyButton, Head, Load } from "@/components/ui";
import { download, query, useApi } from "@/lib/api";
import { To, useNav } from "@/lib/nav";
import type { FileInfo } from "@/lib/types";

export function DocsView({ base, repo }: ViewProps) {
  const nav = useNav();
  const path = nav.get("path");
  const page = useApi<{ markdown: string }>(`${base}/docs${query({ path })}`);
  const files = useApi<FileInfo[]>(`${base}/files`);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <div className="docs">
      <Head title="Documentation">Generated from signatures, resolved references and the authors’ own comments. Undocumented code is listed as such, not described.</Head>
      <div className="docs-head">
        <div>
          <label htmlFor="page" className="sr-only">Page</label>
          <select id="page" value={path ?? ""} onChange={(e) => nav.go({ view: "docs", path: e.target.value || null })}>
            <option value="">Overview</option>
            {files.data
              ?.filter((f) => !f.is_test && f.symbols > 0)
              .map((f) => (
                <option key={f.path}>{f.path}</option>
              ))}
          </select>
        </div>
        {path && (
          <To place={{ view: "files", path }} className="button">
            Source
          </To>
        )}
        {page.data && <CopyButton text={page.data.markdown} label="Copy Markdown" />}
        <button type="button" className="quiet" onClick={() => download(`${base}/docs.zip`, `${repo.name.replaceAll("/", "-")}-docs.zip`).catch((e) => setProblem(e.message))}>
          Download all pages
        </button>
      </div>
      {problem && (
        <p className="warn" role="alert">
          {problem}
        </p>
      )}
      <Load from={page} label="Writing the page">
        {(data) => <Markdown source={data.markdown} />}
      </Load>
    </div>
  );
}
