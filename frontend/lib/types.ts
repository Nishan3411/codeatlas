export type Confidence = "exact" | "import" | "name";

export interface Job {
  id: string;
  status: "queued" | "running" | "done" | "failed";
  phase: string | null;
  done: number;
  total: number;
  error: string | null;
}

export interface Stats {
  files: number;
  lines: number;
  test_files: number;
  symbols: number;
  vectors: number;
  flags: number;
  files_with_parse_errors: number;
  languages: { lang: string; files: number; lines: number }[];
  graph: { edges: number; confidence: Partial<Record<Confidence, number>>; references: Record<string, number> };
  embedder: string | null;
  skipped: Record<string, number>;
  timings: { total: number };
}

export interface Repo {
  id: string;
  name: string;
  kind: "git" | "local";
  source: string;
  ref: string | null;
  indexed_at: number | null;
  commit_sha: string | null;
  created_at: number;
  stats: Stats | null;
  job: Job | null;
}

export interface Config {
  version: string;
  embedder: string | null;
  embedder_kind: string;
  llm: { enabled: boolean; model: string | null };
  git_hosts: string[];
  local_folders: boolean;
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
  parent_id: number | null;
  signature: string;
  doc: string;
  exported: boolean;
  lang: string;
}

export interface Edge {
  src: SymbolRef;
  dst: SymbolRef;
  kind: string;
  confidence: Confidence;
  rule: string;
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

export interface FileInfo {
  id: number;
  path: string;
  lang: string;
  lines: number;
  is_test: number;
  parse_errors: number;
  flags: number;
  symbols: number;
}

/** [line, id of the target, certainty, kind of reference, number of candidates] */
export type CodeLink = [number, number, Confidence, string, number];
export interface FileLinks {
  links: CodeLink[];
  targets: SymbolRef[];
  used: Record<string, number>;
}

export interface GalaxyData {
  files: { path: string; lang: string; lines: number; symbols: number; is_test: number }[];
  /** [index of the file that refers, index of the file it needs, references, certainty] */
  links: [number, number, number, Confidence][];
}

export interface Definition extends Omit<FullSymbol, "parent_id"> {
  used_by: number;
  uses: number;
}
export interface Definitions {
  total: number;
  offset: number;
  rows: Definition[];
}

export interface OutsidePackage {
  name: string;
  origin: "package" | "standard" | "unresolved";
  imports: number;
  modules: { name: string; imports: number }[];
  files: { path: string; is_test: boolean; imports: number }[];
}

export interface Commit {
  sha: string;
  at: number;
  author: string;
  subject: string;
  more: number;
  files: { path: string; change: string }[];
}
export interface History {
  recorded: boolean;
  commits: Commit[];
  files: { path: string; lines: number; is_test: number; commits: number; last: number; used_by: number }[];
}

export interface Flag {
  path: string;
  line: number;
  kind: string;
  excerpt: string;
}

export interface FilePage {
  path: string;
  lang: string;
  lines: number;
  parse_errors: number;
  content: string;
  symbols: FullSymbol[];
  flags: Flag[];
}

export interface AstNode {
  type: string;
  field: string | null;
  error: boolean;
  start: [number, number];
  end: [number, number];
  bytes: [number, number];
  children: AstNode[];
  more: number;
  text?: string;
}

export interface SearchResult {
  symbol: FullSymbol;
  score: number;
  lexical_rank: number | null;
  semantic_rank: number | null;
  snippet: string;
}

export interface SearchPage {
  query: string;
  mode: string;
  semantic_available: boolean;
  results: SearchResult[];
}

export interface AffectedFile {
  path: string;
  depth: number;
  confidence: Confidence;
  symbols: number;
  line: number;
  via: string;
  relation: string;
}

export interface ImpactSummary {
  dependents: number;
  files: number;
  test_files: number;
  importing_files: number;
  by_confidence: Record<Confidence, number>;
  max_depth: number;
  truncated: boolean;
}

export interface Impact {
  targets: SymbolRef[];
  summary: ImpactSummary;
  dependents: {
    symbol: SymbolRef;
    depth: number;
    confidence: Confidence;
    relation: string;
    rule: string;
    via: SymbolRef;
    evidence: { path: string; line: number; lines: number[] };
  }[];
  files: AffectedFile[];
  tests: AffectedFile[];
  importers: { path: string; depth: number }[];
}

export interface Answer {
  question: string;
  topic: string;
  engine: "local" | "claude";
  model?: string;
  sections: {
    title: string;
    statements: { text: string; confidence: Confidence | null; citations: { path: string; line: number; text: string }[] }[];
  }[];
  primary: { path: string; symbols: SymbolRef[] }[];
  impact: { summary: ImpactSummary; targets: SymbolRef[] } | null;
  citations_checked: number;
  citations_rejected: number;
  notes: string[];
  markdown: string;
  took_ms: number;
}

export interface GraphNode {
  id: number;
  label: string;
  kind: string;
  path: string;
  line: number;
  level: number;
  is_test: boolean;
}

export interface SymbolGraph {
  center: number;
  nodes: GraphNode[];
  edges: { src: number; dst: number; kind: string; confidence: Confidence; rule: string; line: number | null }[];
  truncated: boolean;
}

export interface Architecture {
  prefix: string;
  nodes: {
    id: string;
    label: string;
    files: number;
    lines: number;
    symbols: number;
    langs: Record<string, number>;
    is_file: boolean;
  }[];
  edges: { src: string; dst: string; weight: number; cyclic: boolean; back: boolean }[];
  outside: { incoming: number; outgoing: number };
  mermaid: string;
}
