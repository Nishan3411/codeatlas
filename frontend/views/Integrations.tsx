"use client";

import type { MainProps } from "@/components/Shell";
import { CopyButton, Head } from "@/components/ui";
import { useApi } from "@/lib/api";
import type { Definitions } from "@/lib/types";

function Lines({ text }: { text: string }) {
  return (
    <div className="lines">
      <pre tabIndex={0}>{text}</pre>
      <CopyButton text={text} />
    </div>
  );
}

export function IntegrationsView({ config, repos }: MainProps) {
  const origin = typeof location === "undefined" ? "http://127.0.0.1:7300" : location.origin;
  const repo = repos.find((r) => r.indexed_at);
  const used = useApi<Definitions>(repo ? `/api/repos/${repo.id}/definitions?limit=1` : null);
  const name = used.data?.rows[0]?.qualname ?? "UserStore.find_user";
  const short = repo?.name.split("/").pop() ?? "flask";
  return (
    <div className="integrations">
      <Head title="Integrations">The same index, from where you work.</Head>
      <section>
        <h2>VS Code</h2>
        <div>
          <p>Search, explain the symbol under the cursor, show the impact of changing it, and ask questions, without leaving the editor. The extension talks to this server.</p>
          <Lines text={"cd vscode-extension && npm ci && npm run package\ncode --install-extension codeatlas-0.1.0.vsix"} />
          <p>
            Then set <code>codeatlas.serverUrl</code> to <code>{origin}</code>. It is not in the marketplace, and it has been tested against a real server but not inside the editor yet.
          </p>
        </div>
      </section>
      <section>
        <h2>Command line</h2>
        <div>
          <p>Useful in scripts, for example to list the tests for a change.</p>
          <Lines text={`python -m codeatlas search ${short} "read the configuration"\npython -m codeatlas ask ${short} "Where are errors handled?"\npython -m codeatlas impact ${short} ${name}\npython -m codeatlas docs ${short}`} />
        </div>
      </section>
      <section>
        <h2>HTTP API</h2>
        <div>
          <p>
            JSON over HTTP. The full description is at <a href="/api/openapi.json">/api/openapi.json</a>.
          </p>
          <Lines text={`curl -s "${origin}/api/repos/${repo?.id ?? "ID"}/ask" \\\n  -H 'Content-Type: application/json' \\\n  -d '{"question": "Where are errors handled?"}'`} />
          <p>Other websites cannot call it from a browser: the server checks the Host and Origin headers. An address other than this computer needs an access token.</p>
        </div>
      </section>
      <section>
        <h2>Git hosts</h2>
        <div>
          <p>
            Repositories come from {config.git_hosts.join(", ")}. Set <code>CODEATLAS_GIT_HOSTS</code> to change the list. For private repositories on GitHub, give the server a read-only token in <code>CODEATLAS_GIT_TOKEN</code>. It is sent to github.com only.
          </p>
          <p>{config.local_folders ? "Local folders may be added too." : "Local folders are off. Start the server with --allow-root and a folder to allow them."}</p>
        </div>
      </section>
      <section>
        <h2>Claude</h2>
        <div>
          <p>
            {config.llm.enabled
              ? `Questions are answered by ${config.llm.model}. The excerpts it needs are sent to Anthropic.`
              : "Off. With an ANTHROPIC_API_KEY on the server, Claude writes the answers from excerpts of the code, which are then sent to Anthropic. The citation check stays the same."}
          </p>
        </div>
      </section>
    </div>
  );
}
