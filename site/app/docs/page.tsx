import type { Metadata } from "next";
import { REPO } from "~/components/repo";

export const metadata: Metadata = { title: "Install", description: "Install CodeAtlas, index your first repository, and use the command line, the API and the VS Code extension." };
const settings: [string, string][] = [
  ["CODEATLAS_PORT", "7300"],
  ["CODEATLAS_HOST", "127.0.0.1. Any other address needs an access token."],
  ["CODEATLAS_ACCESS_TOKEN", "empty. The browser and the extension send it with every request."],
  ["CODEATLAS_LOCAL_ROOTS", "empty. Folders that may be indexed from the browser."],
  ["CODEATLAS_GIT_HOSTS", "github.com, gitlab.com, bitbucket.org, codeberg.org"],
  ["CODEATLAS_GIT_TOKEN", "empty. A read-only token for private repositories on GitHub."],
  ["CODEATLAS_HISTORY", "200 commits. 0 turns the history off."],
  ["ANTHROPIC_API_KEY", "empty. With a key, Claude writes the answers and receives the excerpts it needs for that."],
];

export default function Docs() {
  return (
    <article className="page">
      <header>
        <h1>Install</h1>
        <p className="lede">You need Python 3.12, uv, Node 24 and git. The model for search by meaning is a download of 65 MB, once.</p>
      </header>
      <nav className="toc" aria-label="On this page">
        <a href="#start">Start</a>
        <a href="#first">First repository</a>
        <a href="#cli">Command line</a>
        <a href="#api">API</a>
        <a href="#code">VS Code</a>
        <a href="#settings">Settings</a>
        <a href="#limits">Limits</a>
      </nav>
      <section id="start">
        <h2>Start</h2>
        <pre tabIndex={0}>{`git clone ${REPO}
cd codeatlas
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -r requirements.txt -e .
.venv/bin/python -m codeatlas models pull static
(cd frontend && npm ci && npm run build)
.venv/bin/python -m codeatlas serve   # http://127.0.0.1:7300`}</pre>
      </section>
      <section id="first">
        <h2>First repository</h2>
        <ol className="steps">
          <li>
            <b>Add a repository.</b> Paste its address. Indexing 970 files took 2.3 seconds on a MacBook with an M5, without the download.
          </li>
          <li>
            <b>Look at the overview.</b> It names the definitions that are used from the most places. These are a good start.
          </li>
          <li>
            <b>Open one.</b> Underlined names lead on, and the panel at the right shows who uses it.
          </li>
          <li>
            <b>Press Ctrl K or ⌘K</b> to go to any file, definition or page. A question mark shows all shortcuts.
          </li>
        </ol>
        <p>
          For a folder on your computer, start the server with <code>--allow-root ~/Projects</code>. Only folders under an allowed root can be added.
        </p>
      </section>
      <section id="cli">
        <h2>Command line</h2>
        <pre tabIndex={0}>{`python -m codeatlas index https://github.com/getredash/redash
python -m codeatlas search redash "prevent requests to internal addresses"
python -m codeatlas ask redash "Where are alerts evaluated?"
python -m codeatlas impact redash User.hash_password
python -m codeatlas docs redash`}</pre>
      </section>
      <section id="api">
        <h2>API</h2>
        <pre tabIndex={0}>{`curl -s 127.0.0.1:7300/api/repos/$REPO/ask \\
  -H 'Content-Type: application/json' \\
  -d '{"question": "Where are alerts evaluated?"}'`}</pre>
        <p>
          The server describes all its endpoints at <code>/api/openapi.json</code>.
        </p>
      </section>
      <section id="code">
        <h2>VS Code</h2>
        <pre tabIndex={0}>{`cd vscode-extension && npm ci && npm run package
code --install-extension codeatlas-0.1.0.vsix`}</pre>
        <p>The extension is not in the marketplace. It has been tested against a real server, but not inside the editor yet.</p>
      </section>
      <section id="settings">
        <h2>Settings</h2>
        <dl className="terms-list">
          {settings.map(([k, v]) => (
            <div key={k}>
              <dt>
                <code>{k}</code>
              </dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <p>
          Containers, TLS and backups are in the <a href={`${REPO}/blob/main/docs/DEPLOYMENT.md`}>deployment guide</a>. How the engine works is in the{" "}
          <a href={`${REPO}/blob/main/docs/ARCHITECTURE.md`}>architecture notes</a>.
        </p>
      </section>
      <section id="limits">
        <h2>Limits</h2>
        <ul className="plain">
          <li>Calls through callbacks, containers, reflection and dependency injection are missed.</li>
          <li>The local answers say where and what, not why. Claude has been tested with a simulated API only.</li>
          <li>Repositories above 500 MB or 20,000 source files are refused, unless you change that. The largest one so far had 120,000 lines.</li>
          <li>There is one shared access token and there are no user accounts.</li>
        </ul>
      </section>
    </article>
  );
}
