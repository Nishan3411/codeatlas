import * as THREE from "three";
import { highlight } from "@/lib/highlight";
import { placeMarks } from "@/lib/links";
import type { Story } from "./data";

const INK: Record<string, string> = { comment: "#8191ab", string: "#8fd6b0", number: "#f0b48a", keyword: "#b9a2ff" };
const SIZE = 26;
const LINE = 42;
const DASH = { exact: [], import: [9, 5], name: [2, 5] };

/** The chosen function as it stands in the editor of the app, drawn once and put on a plane. */
export function paper(story: Story, small: boolean) {
  const [columns, rows] = small ? [58, 24] : [96, 27];
  const focus = story.line - story.first;
  const from = focus - Math.round(rows * 0.56);
  const all = highlight(story.code, "python");
  const marks = placeMarks(story.code, story.links);
  const cut = small ? 12 : 8;
  const canvas = document.createElement("canvas");
  const g = canvas.getContext("2d")!;
  const font = `450 ${SIZE}px "JetBrains Mono Variable"`;
  g.font = font;
  const char = g.measureText("m").width;
  const gutter = char * 6;
  const top = 64;
  canvas.width = Math.round(gutter + columns * char);
  canvas.height = top + rows * LINE + 20;
  g.fillStyle = "#0e1420";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = "#131c2a";
  g.fillRect(0, 0, canvas.width, top - 12);
  g.fillStyle = "#61a8ff";
  g.fillRect(0, 0, char * 17, 4);
  g.font = `500 24px "Geist Variable"`;
  g.textBaseline = "middle";
  g.fillStyle = "#e7edf7";
  g.fillText(story.file.split("/").pop()!, char * 1.6, (top - 8) / 2);
  g.font = font;
  g.fontVariantCaps = "normal";
  for (let r = 0; r < rows; r++) {
    const i = from + r;
    const spans = all[i];
    if (!spans) continue;
    const y = top + r * LINE + LINE / 2;
    if (i === focus) {
      g.fillStyle = "#33291a";
      g.fillRect(0, y - LINE / 2, canvas.width, LINE);
      g.fillStyle = "#f5c573";
      g.fillRect(0, y - LINE / 2, 5, LINE);
    }
    g.textAlign = "right";
    g.fillStyle = i === focus ? "#e7edf7" : "#8191ab";
    g.fillText(String(story.first + i), gutter - char * 1.6, y);
    g.textAlign = "left";
    let column = 0;
    for (const span of spans) {
      const shown = span.text.slice(Math.max(0, cut - column));
      g.fillStyle = INK[span.kind ?? ""] ?? "#e7edf7";
      if (shown) g.fillText(shown, gutter + (Math.max(column, cut) - cut) * char, y);
      column += span.text.length;
    }
    for (const m of marks.filter((x) => x.line === i + 1 && x.from >= cut)) {
      g.strokeStyle = "#61a8ff";
      g.lineWidth = 2.5;
      g.setLineDash(DASH[m.level]);
      g.beginPath();
      g.moveTo(gutter + (m.from - cut) * char, y + SIZE * 0.62);
      g.lineTo(gutter + (m.to - cut) * char, y + SIZE * 0.62);
      g.stroke();
    }
    g.setLineDash([]);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.anisotropy = 8;
  map.colorSpace = THREE.NoColorSpace;
  return { map, ratio: canvas.width / canvas.height };
}
