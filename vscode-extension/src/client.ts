/** The part of the CodeAtlas HTTP API that the extension uses. No dependency on `vscode`. */

export type Confidence = "exact" | "import" | "name";

export interface RepoInfo {
  id: string;
  name: string;
  kind: "git" | "local";
  source: string;
  indexed_at: number | null;
}

export interface SymbolRef {
  id: number;
  kind: string;
  name: string;
  qualname: string;
  path: string;
  start_line: number;
  end_line: number;
  name_line: number;
  is_test: boolean;
}

export interface FullSymbol extends SymbolRef {
  signature: string;
  doc: string;
  lang: string;
}

export interface Edge {
  src: SymbolRef;
  dst: SymbolRef;
  kind: string;
  confidence: Confidence;
  path: string;
  lines: number[];
  candidates: number;
}

export interface SymbolPage extends FullSymbol {
  source: string;
  source_truncated: boolean;
  incoming: Edge[];
  outgoing: Edge[];
}

export interface SearchResult {
  symbol: FullSymbol;
  snippet: string;
}

export interface AffectedFile {
  path: string;
  depth: number;
  confidence: Confidence;
  line: number;
  via: string;
  relation: string;
}

export interface Impact {
  targets: SymbolRef[];
  summary: { dependents: number; files: number; test_files: number; importing_files: number; truncated: boolean };
  files: AffectedFile[];
  tests: AffectedFile[];
}

export class CodeAtlasError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

const TIMEOUT_MS = 60_000;

export class Client {
  private readonly base: string;

  constructor(
    server: string,
    private readonly token = "",
  ) {
    let url: URL;
    try {
      url = new URL(server);
    } catch {
      throw new CodeAtlasError(`"${server}" is not a valid server address.`);
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new CodeAtlasError("The server address must start with http:// or https://.");
    }
    if (token && url.protocol === "http:" && !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
      throw new CodeAtlasError("Refusing to send the access token over plain http to another machine. Use https.");
    }
    this.base = url.origin + url.pathname.replace(/\/+$/, "");
  }

  repos(): Promise<RepoInfo[]> {
    return this.call("/api/repos");
  }

  symbolsNamed(repo: string, name: string): Promise<FullSymbol[]> {
    return this.call(`${at(repo)}/symbols?${new URLSearchParams({ name })}`);
  }

  symbol(repo: string, id: number): Promise<SymbolPage> {
    return this.call(`${at(repo)}/symbols/${id}`);
  }

  /** The innermost symbol around a line, or null where nothing is indexed. */
  async symbolAt(repo: string, path: string, line: number): Promise<FullSymbol | null> {
    try {
      return await this.call(`${at(repo)}/at?${new URLSearchParams({ path, line: String(line) })}`);
    } catch (error) {
      if (error instanceof CodeAtlasError && error.status === 404) return null;
      throw error;
    }
  }

  async search(repo: string, query: string, signal?: AbortSignal): Promise<SearchResult[]> {
    const page = await this.call<{ results: SearchResult[] }>(
      `${at(repo)}/search?${new URLSearchParams({ q: query, limit: "30" })}`,
      { signal },
    );
    return page.results;
  }

  impact(repo: string, symbol: number, depth: number, weakest: Confidence): Promise<Impact> {
    const query = new URLSearchParams({ symbol: String(symbol), depth: String(depth), min_confidence: weakest });
    return this.call(`${at(repo)}/impact?${query}`);
  }

  async ask(repo: string, question: string): Promise<string> {
    const answer = await this.call<{ markdown: string }>(`${at(repo)}/ask`, { body: { question } });
    return answer.markdown;
  }

  private async call<T>(path: string, options: { body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(this.base + path, {
        method: options.body === undefined ? "GET" : "POST",
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
        // A redirect could carry the token to another address.
        redirect: "error",
      });
    } catch (error) {
      if (options.signal?.aborted) throw error;
      throw new CodeAtlasError(
        timeout.aborted ? `${this.base} did not answer in time.` : `No CodeAtlas server answers at ${this.base}.`,
      );
    }
    if (response.status === 401) {
      throw new CodeAtlasError('The server wants an access token. Run "CodeAtlas: Set Access Token".', 401);
    }
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const detail = (data as { detail?: unknown } | null)?.detail;
      throw new CodeAtlasError(typeof detail === "string" ? detail : `The server answered ${response.status}.`, response.status);
    }
    if (data === null) throw new CodeAtlasError(`${this.base} did not answer with JSON. Is it a CodeAtlas server?`);
    return data as T;
  }
}

function at(repo: string): string {
  return `/api/repos/${encodeURIComponent(repo)}`;
}
