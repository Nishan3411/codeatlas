import type { FileLinks } from "@/lib/types";

export interface SkyData {
  /** path, language, lines, definitions, 1 for a test */
  files: [string, string, number, number, number][];
  links: [number, number, number][];
}
export interface End {
  label: string;
  path: string;
  line: number;
  is_test: boolean;
  level: "exact" | "import" | "name";
}
export interface Story {
  repo: { name: string; commit: string; files: number; lines: number; symbols: number; references: number };
  file: string;
  definitions: [string, string, number, number][];
  name: string;
  line: number;
  first: number;
  code: string;
  above: End[];
  below: End[];
  links: FileLinks;
  lines: number;
}
