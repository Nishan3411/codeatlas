/** A real CodeAtlas server with a small repository, for the tests. */

import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

const PROJECT = path.resolve(__dirname, "../../..");

export const FILES: Record<string, string> = {
  "app/auth.py": [
    '"""Log users in."""',
    "from .store import find_user",
    "",
    "",
    "def check_password(user, password):",
    '    """Compare a password with the stored one. ![x](http://example.com/x.png)"""',
    '    return user["password"] == password',
    "",
    "",
    "def login(name, password):",
    "    user = find_user(name)",
    "    return check_password(user, password)",
    "",
  ].join("\n"),
  "app/store.py": 'def find_user(name):\n    """Look a user up by name."""\n    return {"name": name, "password": "x"}\n',
  "app/web.py": "from .auth import login\n\n\ndef post_login(request):\n    return login(request.name, request.password)\n",
  "tests/test_auth.py": 'from app.auth import login\n\n\ndef test_login():\n    assert login("a", "x")\n',
};

async function freePort(): Promise<number> {
  for (let port = 7330; port < 7340; port++) {
    const free = await new Promise<boolean>((resolve) => {
      const probe = createServer()
        .once("error", () => resolve(false))
        .listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
    });
    if (free) return port;
  }
  throw new Error("no free port in 7330-7339");
}

export class TestServer {
  private constructor(
    readonly url: string,
    readonly folder: string,
    readonly repo: string,
    private readonly tmp: string,
    private readonly process: ChildProcess,
  ) {}

  static async start(token = ""): Promise<TestServer> {
    const tmp = await realpath(await mkdtemp(path.join(tmpdir(), "codeatlas-ext-")));
    const folder = path.join(tmp, "roots", "shop");
    for (const [name, text] of Object.entries(FILES)) {
      await mkdir(path.dirname(path.join(folder, name)), { recursive: true });
      await writeFile(path.join(folder, name), text);
    }
    const port = await freePort();
    const venv = path.join(PROJECT, ".venv", "bin", "python");
    const python = process.env.CODEATLAS_PYTHON ?? (existsSync(venv) ? venv : "python3");
    const child = spawn(python, ["-m", "codeatlas", "serve"], {
      cwd: tmp,
      stdio: ["ignore", "ignore", "pipe"],
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        CODEATLAS_DATA_DIR: path.join(tmp, "data"),
        CODEATLAS_LOCAL_ROOTS: path.join(tmp, "roots"),
        CODEATLAS_EMBEDDER: "hashing",
        CODEATLAS_PORT: String(port),
        CODEATLAS_ACCESS_TOKEN: token,
      },
    });
    let log = "";
    child.stderr!.on("data", (chunk) => (log += chunk));
    const url = `http://127.0.0.1:${port}`;
    const headers = { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) };
    const call = async (route: string, body?: unknown) =>
      (await fetch(url + route, { headers, method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined })).json() as Promise<any>;
    try {
      for (let tries = 0; ; tries++) {
        if (child.exitCode !== null || tries > 300) throw new Error(`the server did not start: ${log}`);
        if (await fetch(`${url}/healthz`).then((r) => r.ok, () => false)) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      const { id } = await call("/api/repos", { path: folder });
      for (let tries = 0; ; tries++) {
        const { job } = await call(`/api/repos/${id}`);
        if (job.status === "done") return new TestServer(url, folder, id, tmp, child);
        if (job.status === "failed" || tries > 600) throw new Error(`indexing failed: ${JSON.stringify(job)}`);
        await new Promise((r) => setTimeout(r, 100));
      }
    } catch (error) {
      child.kill("SIGKILL");
      throw error;
    }
  }

  async stop(): Promise<void> {
    const gone = new Promise((resolve) => this.process.once("exit", resolve));
    this.process.kill("SIGTERM");
    await gone;
    await rm(this.tmp, { recursive: true, force: true });
  }
}
