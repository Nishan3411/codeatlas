/**
 * Places every file of a repository in space, the same way each time: folders become small discs along two spiral
 * arms, with the folder that the others need most in the middle. Inside a disc, the files with the most references
 * are nearest to its centre. Nothing is random, so a file is always found at the same spot.
 */
export interface SkyFile {
  path: string;
  lines: number;
  is_test: number | boolean;
}
export type SkyLink = readonly [number, number, number, ...unknown[]];
export interface Star {
  x: number;
  y: number;
  z: number;
  /** Radius, from the number of lines. */
  size: number;
  group: number;
  /** References to and from other files. */
  weight: number;
}
export interface Cluster {
  name: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  /** How far the disc leans, in radians. */
  lean: number;
  files: number[];
  lines: number;
}
export interface Sky {
  stars: Star[];
  clusters: Cluster[];
  radius: number;
}

/** Splits the largest folder again and again, so that the number of groups fits the picture and not the depth of the tree. */
export function folders(paths: string[], target = 14): Map<string, number[]> {
  const groups = new Map<string, number[]>([["", paths.map((_, i) => i)]]);
  const final = new Set<string>();
  while (groups.size < target) {
    const next = [...groups].filter(([name, files]) => !final.has(name) && files.length > 3).sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1))[0];
    if (!next) break;
    const [name, files] = next;
    const cut = name ? name.length + 1 : 0;
    const parts = new Map<string, number[]>();
    for (const i of files) {
      const rest = paths[i]!.slice(cut);
      const slash = rest.indexOf("/");
      const key = slash < 0 ? name : paths[i]!.slice(0, cut + slash);
      parts.set(key, [...(parts.get(key) ?? []), i]);
    }
    if (parts.has(name)) final.add(name);
    if ((parts.size === 1 && parts.has(name)) || (groups.size - 1 + parts.size > target * 1.6 && groups.size > 3)) {
      final.add(name);
      continue;
    }
    groups.delete(name);
    for (const [key, list] of parts) groups.set(key, list);
  }
  return groups;
}

const hash = (text: string) => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10007) / 10007;
};
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

export function placeSky(files: SkyFile[], links: readonly SkyLink[], target = 14): Sky {
  const weight = files.map(() => 0);
  for (const [a, b, n] of links) {
    weight[a]! += n;
    weight[b]! += n;
  }
  const groups = [...folders(files.map((f) => f.path), target)];
  const of = new Array<number>(files.length);
  groups.forEach(([, list], g) => list.forEach((i) => (of[i] = g)));
  // How strongly each pair of folders is tied together. Tests lean on everything, so they do not decide the centre.
  const tie = groups.map(() => groups.map(() => 0));
  const needed = groups.map(() => 0);
  for (const [a, b, n] of links) {
    const [ga, gb] = [of[a]!, of[b]!];
    if (ga === gb) continue;
    tie[ga]![gb]! += n;
    tie[gb]![ga]! += n;
    if (!files[a]!.is_test) needed[gb]! += n;
    needed[gb]! += n * 0.05;
  }
  const order = groups.map((_, g) => g).sort((a, b) => needed[b]! - needed[a]! || groups[b]![1].length - groups[a]![1].length);
  const core = order.shift();
  const clusters: (Cluster | undefined)[] = groups.map(() => undefined);
  const reach = (n: number) => 1.15 * Math.sqrt(n) + 0.9;
  const put = (g: number, x: number, z: number) => {
    const [name, list] = groups[g]!;
    clusters[g] = {
      name: name || "(top level)",
      x,
      y: (hash(`${name}y`) - 0.5) * 2.4,
      z,
      radius: reach(list.length),
      lean: (hash(name || "(top level)") - 0.5) * 0.9,
      files: list,
      lines: list.reduce((sum, i) => sum + files[i]!.lines, 0),
    };
  };
  if (core !== undefined) {
    put(core, 0, 0);
    order.sort((a, b) => tie[b]![core]! - tie[a]![core]! || groups[b]![1].length - groups[a]![1].length);
  }
  for (const g of order) {
    const own = reach(groups[g]![1].length);
    // Walk outwards along both arms and take the first free place.
    search: for (let step = 0; step < 4000; step++) {
      const angle = step * 0.05;
      const r = 2.2 * Math.exp(angle * 0.27);
      for (const arm of [0, Math.PI]) {
        const [x, z] = [Math.cos(angle + arm) * r, Math.sin(angle + arm) * r];
        if (clusters.every((c) => !c || Math.hypot(c.x - x, c.z - z) > c.radius + own + 0.7)) {
          put(g, x, z);
          break search;
        }
      }
    }
  }
  const stars = new Array<Star>(files.length);
  clusters.forEach((c, g) => {
    if (!c) return;
    const [lean, turn] = [c.lean, hash(`${c.name}t`) * Math.PI * 2];
    [...c.files]
      .sort((a, b) => weight[b]! - weight[a]! || (files[a]!.path < files[b]!.path ? -1 : 1))
      .forEach((i, k) => {
        const r = 1.15 * Math.sqrt(k);
        const at = turn + k * GOLDEN;
        const [u, v] = [Math.cos(at) * r, Math.sin(at) * r];
        stars[i] = {
          x: c.x + u,
          y: c.y + v * Math.sin(lean) + (hash(files[i]!.path) - 0.5) * 0.5,
          z: c.z + v * Math.cos(lean),
          size: 0.09 + 0.012 * Math.sqrt(files[i]!.lines),
          group: g,
          weight: weight[i]!,
        };
      });
  });
  const placed = clusters.filter((c) => c !== undefined);
  return { stars, clusters: placed, radius: Math.max(1, ...placed.map((c) => Math.hypot(c.x, c.z) + c.radius)) };
}

/** Like the colour of a star: blue for a file that few need, through white, to gold for one that many need. */
const HEAT = { dark: ["#4C7FD6", "#61A8FF", "#A9D3FF", "#F4EBD8", "#FFC868"], light: ["#7D9CCB", "#3F7BD1", "#1B5CC0", "#8A5F9C", "#B26A00"] };
export function heat(value: number, most: number, theme: "dark" | "light"): string {
  const at = Math.sqrt(value / Math.max(1, most)) * 4;
  const [a, b] = [HEAT[theme][Math.min(3, Math.floor(at))]!, HEAT[theme][Math.min(4, Math.floor(at) + 1)]!];
  const part = Math.min(1, at - Math.min(3, Math.floor(at)));
  const mix = [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - part) + parseInt(b.slice(i, i + 2), 16) * part));
  return `rgb(${mix.join(" ")})`;
}

/** Colours of the languages. They differ in lightness too, and a legend always names them. */
export const LANGS: Record<string, { name: string; dark: string; light: string }> = {
  python: { name: "Python", dark: "#61A8FF", light: "#1D5FC4" },
  typescript: { name: "TypeScript", dark: "#5DDFCA", light: "#0B7A68" },
  tsx: { name: "TSX", dark: "#B9A2FF", light: "#6A45C9" },
  javascript: { name: "JavaScript", dark: "#F5C573", light: "#8A5A00" },
  go: { name: "Go", dark: "#8FE3F5", light: "#0A6F88" },
  java: { name: "Java", dark: "#FF9B7D", light: "#B2441F" },
};
export const langName = (lang: string) => LANGS[lang]?.name ?? lang;
