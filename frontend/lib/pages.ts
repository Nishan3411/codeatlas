import type { View } from "./nav";

export interface PageInfo {
  view: View;
  name: string;
  about: string;
  icon: string;
  key?: string;
}

/** Pages of one repository, in the order of the navigation. The key goes after G. */
export const REPO_PAGES: PageInfo[] = [
  { view: "overview", name: "Overview", about: "What is in this repository, and where to start", icon: "gauge", key: "o" },
  { view: "files", name: "Code", about: "Files, editor, links and the assistant", icon: "code", key: "c" },
  { view: "map", name: "Architecture", about: "Folders, how they depend on each other, and every file at once", icon: "galaxy", key: "a" },
  { view: "search", name: "Search", about: "By name or by meaning", icon: "search", key: "s" },
  { view: "ask", name: "Ask", about: "Questions answered with lines you can open", icon: "ask", key: "q" },
  { view: "deps", name: "Dependencies", about: "Which folder needs which, and packages from outside", icon: "matrix", key: "d" },
  { view: "functions", name: "Functions", about: "Every definition, by use, size or name", icon: "function", key: "f" },
  { view: "impact", name: "Change impact", about: "What a change would reach", icon: "impact", key: "i" },
  { view: "docs", name: "Documentation", about: "Pages generated from the index", icon: "book", key: "w" },
  { view: "history", name: "History", about: "Recent commits and the files that change most", icon: "history", key: "h" },
];

export const MAIN_PAGES: PageInfo[] = [
  { view: "home", name: "Repositories", about: "Everything that is indexed", icon: "shelf", key: "r" },
  { view: "import", name: "Add a repository", about: "From a git host or a folder", icon: "plus", key: "n" },
  { view: "integrations", name: "Integrations", about: "VS Code, command line and HTTP API", icon: "plug", key: "e" },
  { view: "settings", name: "Settings", about: "Appearance, shortcuts and stored data", icon: "gear", key: "," },
];
export const MAIN_VIEWS = new Set<string>(MAIN_PAGES.map((p) => p.view));
