/** Finding the repository and the symbol that the user means. No dependency on `vscode`. */

import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { Client, FullSymbol, RepoInfo, SymbolRef } from "./client";

/** `git@github.com:Owner/Name.git` and `https://github.com/Owner/Name` both become `github.com/owner/name`. */
export function normaliseRemote(url: string): string | null {
  const text = url.trim().replace(/\/+$/, "").replace(/\.git$/i, "");
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)([^\s]+)$/.exec(text);
  if (scp) return `${scp[1]}/${scp[2]!.replace(/^\/+/, "")}`.toLowerCase();
  try {
    const parsed = new URL(text);
    if (!parsed.hostname) return null;
    return `${parsed.hostname}${parsed.pathname}`.toLowerCase();
  } catch {
    return null;
  }
}

/** The remotes named in a git config, "origin" first. */
export function remotesIn(config: string): string[] {
  const found: { name: string; url: string }[] = [];
  let remote: string | null = null;
  for (const line of config.split(/\r?\n/)) {
    const section = /^\s*\[([^\]]*)\]/.exec(line);
    if (section) remote = /^remote\s+"(.*)"$/.exec(section[1]!)?.[1] ?? null;
    const url = /^\s*url\s*=\s*(.+?)\s*$/.exec(line);
    if (remote !== null && url) found.push({ name: remote, url: url[1]! });
  }
  return found.sort((a, b) => Number(b.name === "origin") - Number(a.name === "origin")).map((r) => r.url);
}

export interface Match {
  repo: RepoInfo;
  /** The folder on this machine that corresponds to the top of the repository. */
  root: string;
}

/** Match a workspace folder with a repository on the server, by folder path first and git remote second. */
export async function matchRepo(folder: string, repos: RepoInfo[], chosen = ""): Promise<Match | null> {
  const top = await gitTop(folder);
  if (chosen) {
    const repo = repos.find((r) => r.id === chosen);
    if (!repo) return null;
    return { repo, root: repo.kind === "local" && contains(repo.source, folder) ? repo.source : (top ?? folder) };
  }
  const local = repos
    .filter((r) => r.kind === "local" && contains(r.source, folder))
    .sort((a, b) => b.source.length - a.source.length)[0];
  if (local) return { repo: local, root: local.source };
  if (!top) return null;
  const config = await readFile(path.join(top, ".git", "config"), "utf8").catch(() => "");
  for (const url of remotesIn(config)) {
    const wanted = normaliseRemote(url);
    const repo = wanted && repos.find((r) => r.kind === "git" && normaliseRemote(r.source) === wanted);
    if (repo) return { repo, root: top };
  }
  return null;
}

function contains(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

async function gitTop(folder: string): Promise<string | null> {
  for (let at = folder; ; at = path.dirname(at)) {
    if (await stat(path.join(at, ".git")).then(() => true, () => false)) return at;
    if (path.dirname(at) === at) return null;
  }
}

/** Path of a file inside the repository, with forward slashes, or null when it lies outside. */
export function insideRepo(root: string, file: string): string | null {
  if (!contains(root, file) || path.relative(root, file) === "") return null;
  return path.relative(root, file).split(path.sep).join("/");
}

/**
 * Turn a path that the server sent into one on this machine.
 * The server is not trusted to stay inside the folder.
 */
export function onDisk(root: string, relative: string): string | null {
  const full = path.resolve(root, relative);
  return insideRepo(root, full) === null ? null : full;
}

/**
 * The symbols that the cursor may mean, best first.
 *
 * On a reference this is what the reference resolves to, not the function around it.
 * One result means that there is no doubt; several mean that the user should choose.
 */
export async function symbolsAtCursor(
  client: Client,
  repo: string,
  file: string,
  line: number,
  word: string | null,
): Promise<SymbolRef[]> {
  const around: FullSymbol | null = await client.symbolAt(repo, file, line);
  if (!word) return around ? [around] : [];
  if (around?.name === word && line <= Math.max(around.name_line, around.start_line)) return [around];
  if (around) {
    const page = await client.symbol(repo, around.id);
    const targets = page.outgoing.filter((e) => e.dst.name === word && e.path === file);
    const here = targets.filter((e) => e.lines.includes(line));
    const edges = here.length ? here : targets;
    if (edges.length) return unique(edges.map((e) => e.dst));
  }
  const named = (await client.symbolsNamed(repo, word)).filter((s) => s.name === word);
  if (named.length) return [...named].sort((a, b) => Number(b.path === file) - Number(a.path === file));
  return around ? [around] : [];
}

function unique(symbols: SymbolRef[]): SymbolRef[] {
  return [...new Map(symbols.map((s) => [s.id, s])).values()];
}
