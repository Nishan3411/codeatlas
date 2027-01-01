import assert from "node:assert/strict";
import { test } from "node:test";
import { folders, heat, placeSky } from "../lib/galaxy.ts";
import { placeMarks } from "../lib/links.ts";
import { buildMatrix } from "../lib/matrix.ts";
import type { FileLinks, GalaxyData, SymbolRef } from "../lib/types.ts";

const file = (path: string, is_test = 0) => ({ path, lang: "python", lines: 100, symbols: 3, is_test });

test("folders are split until there are enough, and every file is in exactly one", () => {
  const paths = [..."abcde"].flatMap((d) => Array.from({ length: 8 }, (_, i) => `src/${d}/${i}.py`)).concat("setup.py");
  const groups = folders(paths, 6);
  assert.equal([...groups.values()].flat().sort((a, b) => a - b).join(), paths.map((_, i) => i).join());
  assert.ok(groups.has("src/a") && groups.has("src/e"));
});

test("a file always has the same place, and no two folders overlap", () => {
  const files = [..."abcdefgh"].flatMap((d, k) => Array.from({ length: 4 + k * 3 }, (_, i) => file(`${d}/${i}.py`)));
  const links = files.map((_, i) => [i, (i * 7) % 20, 1 + (i % 4)] as const);
  const [one, two] = [placeSky(files, links), placeSky(files, links)];
  assert.deepEqual(one, two);
  assert.equal(one.stars.length, files.length);
  assert.ok(one.stars.every((s) => [s.x, s.y, s.z, s.size].every(Number.isFinite)));
  one.clusters.forEach((a, i) => one.clusters.slice(i + 1).forEach((b) => assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > a.radius + b.radius, `${a.name} and ${b.name}`)));
});

test("an empty repository and a single file are drawn too", () => {
  assert.equal(placeSky([], []).stars.length, 0);
  assert.equal(placeSky([file("a.py")], []).stars.length, 1);
});

test("the colour goes from blue to gold and stays in range", () => {
  assert.equal(heat(0, 50, "dark"), "rgb(76 127 214)");
  assert.equal(heat(50, 50, "dark"), "rgb(255 200 104)");
  assert.equal(heat(0, 0, "light"), "rgb(125 156 203)");
});

test("the matrix puts whoever needs others first, and counts what runs against that", () => {
  const files = ["app", "core", "util"].flatMap((d) => [0, 1, 2, 3, 4].map((i) => file(`${d}/${i}.py`))).concat(file("tests/t.py", 1));
  const data: GalaxyData = { files, links: [[0, 5, 10, "exact"], [5, 10, 6, "exact"], [0, 10, 2, "import"], [10, 0, 1, "import"], [15, 0, 50, "exact"]] };
  const m = buildMatrix(data, false);
  assert.deepEqual(m.names, ["app", "core", "util"]);
  assert.deepEqual([m.against, m.total], [1, 19]);
  assert.equal(m.cells[2]![0], 1);
  assert.equal(buildMatrix(data, true).names[0], "tests");
});

const target = (id: number, name: string, kind = "function"): SymbolRef => ({ id, kind, name, qualname: name, path: `lib/${name}.py`, start_line: 1, end_line: 2, name_line: 1, is_test: false });

test("a reference is found on its line: the call, the whole word, the surest one", () => {
  const source = "from lib import find\nfind_all = find  # find\nx = find(find)\n$a.b(c)";
  const data: FileLinks = {
    targets: [target(1, "find"), target(2, "b"), target(3, "gone")],
    links: [
      [2, 1, "import", "uses", 1],
      [3, 1, "exact", "calls", 1],
      [3, 1, "name", "uses", 1],
      [4, 2, "name", "calls", 3],
      [4, 3, "exact", "calls", 1],
      [99, 1, "exact", "calls", 1],
    ],
    used: {},
  };
  const marks = placeMarks(source, data).map((m) => [m.line, m.from, m.to, m.level]);
  assert.deepEqual(marks, [
    [2, 11, 15, "import"],
    [2, 19, 23, "import"],
    [3, 4, 8, "exact"],
    [3, 9, 13, "name"],
    [4, 3, 4, "name"],
  ]);
});
