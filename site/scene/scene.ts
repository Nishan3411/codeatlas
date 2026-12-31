import * as THREE from "three";
import { heat, placeSky } from "@/lib/galaxy";
import type { SkyData, Story } from "./data";
import { arcs, type Arc } from "@/lib/space/lines";
import { paper } from "./paper";
import { stars } from "@/lib/space/stars";

export interface Label {
  text: string;
  x: number;
  y: number;
  show: number;
  tone: "place" | "file" | "part" | "gold";
  /** Which side of the point the text stands on. */
  side: -1 | 0 | 1;
}
export interface Scene {
  set(s: number, now?: boolean): void;
  mark(paths: string[]): void;
  pointer(x: number, y: number): void;
  resize(): void;
  run(on: boolean): void;
  dispose(): void;
}
interface Options {
  still: boolean;
  small: boolean;
  onReady(): void;
  onFrame(labels: Label[]): void;
}

const { clamp, lerp, smoothstep, degToRad } = THREE.MathUtils;
const between = (s: number, a: number, b: number, c = 99, d = 100) => smoothstep(s, a, b) * (1 - smoothstep(s, c, d));
const breathe = () => new Promise<void>((ok) => setTimeout(ok));
const VIEW = 32;
const HOLD = 1;
const SKY = 0x080c14;

//               galaxy folders folder file inside function line
const AROUND = [-34, -14, 14, 34, 52, 66, 70];
const ABOVE = [21, 52, 36, 42, 44, 14, 8];

const rgb = (text: string): [number, number, number] => {
  const m = text.match(/\d+/g)!.map(Number);
  return [m[0]! / 255, m[1]! / 255, m[2]! / 255];
};
const BLUE = rgb("97 168 255");
const GOLD = rgb("245 197 115");
const TEAL = rgb("93 223 202");
const VIOLET = rgb("185 162 255");
const GREY = rgb("163 178 201");
const KIND: Record<string, [number, number, number]> = { function: BLUE, method: VIOLET, class: TEAL, variable: GREY };
const STYLE = { exact: 0, import: 1, name: 2 };

export async function createScene(canvas: HTMLCanvasElement, data: SkyData, story: Story, o: Options): Promise<Scene> {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // every colour below is final
  renderer.setClearColor(new THREE.Color().setHex(SKY, THREE.LinearSRGBColorSpace));
  // Asking a shader for errors makes the page wait for it.
  renderer.debug.checkShaderErrors = process.env.NODE_ENV !== "production";
  const junk: { dispose(): void }[] = [renderer];
  const keep = <T extends { dispose(): void }>(x: T): T => (junk.push(x), x);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(VIEW, 1, 0.01, 600);
  scene.add(camera);
  await Promise.all(['450 26px "JetBrains Mono Variable"', '500 24px "Geist Variable"'].map((f) => document.fonts.load(f))).catch(() => {});
  await breathe();

  // -- every file, and every reference between two files ------------------------------------------------------------
  const sky = placeSky(data.files.map(([path, , lines, , is_test]) => ({ path, lines, is_test })), data.links);
  const needed = data.files.map(() => 0);
  for (const [, b] of data.links) needed[b]!++;
  const most = Math.max(...needed);
  const chosen = data.files.findIndex((f) => f[0] === story.file);
  const at = sky.stars.map((s) => new THREE.Vector3(s.x, s.y * 1.6, s.z));
  const home = at[chosen]!;
  const folder = sky.stars[chosen]!.group;
  const disc = sky.clusters[folder]!;
  const tied = new Map<number, "in" | "out">();
  for (const [a, b] of data.links) {
    if (a === chosen) tied.set(b, "out");
    if (b === chosen && !tied.has(a)) tied.set(a, "in");
  }
  const body = keep(stars(data.files.length));
  sky.stars.forEach((s, i) => {
    at[i]!.toArray(body.place.array, i * 3);
    body.tint.array.set(rgb(heat(needed[i]!, most, "dark")), i * 3);
    body.look.array.set([s.size * 0.92, 1, 0], i * 3);
  });
  scene.add(body.points);
  await breathe();

  const STEPS = o.small ? 7 : 12;
  const web = keep(new THREE.BufferGeometry());
  const point: number[] = [];
  const about: number[] = [];
  const middle = new THREE.Vector3();
  const p = new THREE.Vector3();
  data.links.forEach(([a, b, n], i) => {
    const [from, to] = [at[a]!, at[b]!];
    const [ga, gb] = [sky.stars[a]!.group, sky.stars[b]!.group];
    middle.addVectors(from, to).multiplyScalar(0.5);
    // Within a folder the lines stay flat; between folders they rise like a bridge.
    middle.y += from.distanceTo(to) * (ga === gb ? 0.1 : 0.2);
    const curve = (t: number) => p.set(0, 0, 0).addScaledVector(from, (1 - t) * (1 - t)).addScaledVector(middle, 2 * t * (1 - t)).addScaledVector(to, t * t);
    for (let k = 0; k < STEPS; k++)
      for (const t of [k / STEPS, (k + 1) / STEPS]) {
        point.push(...curve(t).toArray());
        about.push(t, (i * 0.618) % 1, Math.min(1, 0.35 + Math.log2(n + 1) / 6), ga === folder && gb === folder ? 1 : 0);
      }
  });
  web.setAttribute("position", new THREE.Float32BufferAttribute(point, 3));
  web.setAttribute("about", new THREE.Float32BufferAttribute(about, 4));
  const thread = keep(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      uniforms: { time: { value: 0 }, all: { value: 0.1 }, own: { value: 0 } },
      vertexShader: `attribute vec4 about; uniform float time, all, own; varying float a; varying float w;
        void main() { float run = fract(time * .07 + about.y), d = abs(about.x - run); w = smoothstep(.09, 0., d); a = about.z * (all + own * about.w) * (.8 + 3.2 * w); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
      fragmentShader: `varying float a; varying float w; void main() { gl_FragColor = vec4(mix(vec3(.36, .55, .86), vec3(.86, .92, 1.), w), a); }`,
    }),
  );
  const threads = new THREE.LineSegments(web, thread);
  threads.frustumCulled = false;
  scene.add(threads);
  await breathe();

  // Far lights give the camera something to move against.
  const far = keep(stars(o.small ? 160 : 420));
  for (let i = 0; i < far.place.count; i++) {
    const u = ((i * 0.754877) % 1) * 2 - 1;
    const v = ((i * 0.569840) % 1) * Math.PI * 2;
    const r = 170 + ((i * 0.314159) % 1) * 160;
    far.place.setXYZ(i, Math.cos(v) * Math.sqrt(1 - u * u) * r, u * r, Math.sin(v) * Math.sqrt(1 - u * u) * r);
    far.tint.array.set([0.55, 0.66, 0.86], i * 3);
    far.look.array.set([0.05, 0.18 + ((i * 0.1) % 1) * 0.3, 0], i * 3);
  }
  scene.add(far.points);

  // -- the 16 connections of the file -------------------------------------------------------------------------------
  const wires = keep(
    arcs(
      [...tied].map(([i, way]): Arc => (way === "in" ? { from: at[i]!, to: home, style: 0, colour: GOLD, bow: 0.16 } : { from: home, to: at[i]!, style: 0, colour: BLUE, bow: 0.16 })),
      28,
      o.small ? 1.1 : 1.5,
    ),
  );
  scene.add(wires.mesh);

  // -- inside the file: its definitions, in the order of the source ----------------------------------------------------
  const defs = story.definitions;
  const inner = keep(stars(defs.length));
  const own = defs.map(([name, kind, a, b], i) => {
    const turn = (i / defs.length) * Math.PI * 2 * 1.7 - 0.6;
    const r = 0.17 + 0.021 * i;
    const v = new THREE.Vector3(Math.cos(turn) * r, Math.sin(turn * 0.8) * 0.035, Math.sin(turn) * r).add(home);
    const size = 0.006 + 0.0021 * Math.sqrt(b - a + 1);
    inner.place.setXYZ(i, v.x, v.y, v.z);
    inner.tint.array.set(name === story.name ? GOLD : (KIND[kind] ?? GREY), i * 3);
    inner.look.array.set([size, 1, 0], i * 3);
    return { name, v, size };
  });
  const track: number[] = [];
  for (let k = 0; k < 160; k++)
    for (const q of [k, k + 1]) {
      const i = (q / 160) * (defs.length - 1);
      const turn = (i / defs.length) * Math.PI * 2 * 1.7 - 0.6;
      const r = 0.17 + 0.021 * i;
      track.push(home.x + Math.cos(turn) * r, home.y + Math.sin(turn * 0.8) * 0.035, home.z + Math.sin(turn) * r);
    }
  const orbit = keep(new THREE.BufferGeometry());
  orbit.setAttribute("position", new THREE.Float32BufferAttribute(track, 3));
  const orbitLine = keep(new THREE.LineBasicMaterial({ color: new THREE.Color().setRGB(...GREY, THREE.LinearSRGBColorSpace), transparent: true, depthTest: false }));
  const path = new THREE.LineSegments(orbit, orbitLine);
  scene.add(path, inner.points);
  const centre = own.find((d) => d.name === story.name)!.v;

  // -- one function: who uses it on the left, what it uses on the right ------------------------------------------------
  const last = AROUND.length - 1;
  const facing = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(degToRad(-ABOVE[last - 1]!), degToRad(AROUND[last - 1]!), 0, "YXZ"));
  const tests = story.above.filter((e) => e.is_test).length;
  const ends = [
    ...story.above.map((e, i) => ({ ...e, up: true, i, n: story.above.length })),
    ...story.below.map((e, i) => ({ ...e, up: false, i, n: story.below.length })),
  ].map((e) => {
    const slot = e.n === 1 ? 0 : e.i / (e.n - 1) - 0.5;
    const bend = Math.cos(slot * 2.4);
    const v = new THREE.Vector3((e.up ? -1 : 1) * (o.small ? 0.05 + 0.035 * bend : (e.up ? 0.07 : 0.062) + 0.052 * bend), -slot * (o.small ? 0.3 : 0.25), Math.sin(e.i * 2.4) * 0.035).applyMatrix4(facing).add(centre);
    return { ...e, v };
  });
  const near = keep(stars(ends.length));
  ends.forEach((e, i) => {
    near.tint.array.set(e.is_test ? TEAL : e.up ? GOLD : BLUE, i * 3);
    near.look.array.set([e.is_test ? 0.0022 : 0.0034, 1, 0], i * 3);
  });
  const calls = keep(arcs(ends.map((e): Arc => (e.up ? { from: e.v, to: centre, style: STYLE[e.level], colour: e.is_test ? TEAL : GOLD, bow: 0.05 } : { from: centre, to: e.v, style: STYLE[e.level], colour: BLUE, bow: 0.05 })), 24, o.small ? 1.1 : 1.5));
  scene.add(calls.mesh, near.points);

  // -- the line in its editor ----------------------------------------------------------------------------------------
  const page = paper(story, o.small);
  keep(page.map);
  const sheet = new THREE.Mesh(keep(new THREE.PlaneGeometry(1, 1 / page.ratio)), keep(new THREE.MeshBasicMaterial({ map: page.map, transparent: true, depthTest: false, depthWrite: false })));
  const rim = new THREE.LineSegments(keep(new THREE.EdgesGeometry(sheet.geometry)), keep(new THREE.LineBasicMaterial({ color: new THREE.Color().setRGB(0.42, 0.5, 0.62, THREE.LinearSRGBColorSpace), transparent: true, depthTest: false })));
  sheet.add(rim);
  sheet.renderOrder = 20;
  rim.renderOrder = 21;
  scene.add(sheet);
  await breathe();

  let [W, H, goal, s, going, frame, before, clock] = [1, 1, 0, 0, false, 0, 0, 0];
  let [px, py, sx, sy, ratio, slow, count, dead, ready, flare] = [0, 0, 0, 0, 1, 0, 0, false, false, 0];
  // At the start the files are everywhere. Then each one finds its folder.
  let gather = o.still ? 1 : 0;
  body.material.uniforms.wide!.value = sky.radius * 1.25;
  let marked: number[] = [];
  const spots = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(disc.x, disc.y * 1.6, disc.z), home, home, centre, centre];
  const reach = [sky.radius * 1.95, sky.radius * 2.75, disc.radius * 3.3, 21, 1.45, 0.62, 0.46];
  const look = new THREE.Vector3();
  const eye = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const qa = new THREE.Quaternion();
  const narrow = () => W / H < 0.95;

  const aim = () => {
    const i = clamp(Math.floor(s), 0, last - 1);
    const t = smoothstep(s - i, 0.06, 0.94);
    const wide = narrow() ? 1.65 : Math.max(1, 1.5 / (W / H));
    const [da, db] = [reach[i]! * wide, reach[i + 1]! * wide];
    // Equal steps of scroll bring equal steps of magnification, and the goal stays where it is in the picture.
    const d = Math.exp(lerp(Math.log(da), Math.log(db), t));
    const left = Math.abs(da - db) > 1e-6 ? (d - db) / (da - db) : 1 - t;
    look.lerpVectors(spots[i + 1]!, spots[i]!, left);
    const calm = 1 - smoothstep(s, 0, 1.2);
    const f = degToRad(lerp(AROUND[i]!, AROUND[i + 1]!, t) + Math.sin(clock * 0.06) * 13 * calm + sx * 2.4);
    const e = degToRad(lerp(ABOVE[i]!, ABOVE[i + 1]!, t) - sy * 1.6);
    eye.set(Math.sin(f) * Math.cos(e), Math.sin(e), Math.cos(f) * Math.cos(e)).multiplyScalar(d);
    camera.position.copy(look).add(eye);
    camera.lookAt(look);
    camera.near = Math.max(0.005, d * 0.02);
    camera.aspect = W / H;
    // The text stands at the left, or below in a narrow window. The picture moves out of its way.
    const dx = narrow() ? 0 : -W * lerp(0.17, 0.16, smoothstep(s, 0, 1));
    const dy = narrow() ? H * lerp(0.02, 0.15, smoothstep(s, 0.05, 0.9)) : -H * 0.025 * (1 - smoothstep(s, 0, 1));
    camera.setViewOffset(W, H, dx, dy, W, H);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  };

  const pose = () => {
    const scale = (H * renderer.getPixelRatio()) / (2 * Math.tan(degToRad(VIEW / 2)));
    for (const x of [body, far, inner, near]) {
      x.material.uniforms.scale!.value = scale;
      x.material.uniforms.ratio!.value = renderer.getPixelRatio();
    }
    const inFolder = between(s, 1.35, 1.9);
    const inFile = between(s, 2.4, 2.9);
    const inside = between(s, 3.35, 3.9);
    const single = between(s, 4.3, 4.85);
    const code = smoothstep(s, 5.2, 5.88);
    const lit = flare * (1 - smoothstep(s, 0.5, 1));
    const bright = body.look.array;
    for (let i = 0; i < sky.stars.length; i++) {
      const mine = sky.stars[i]!.group === folder ? 1 : lerp(1, 0.3, inFolder);
      const part = tied.has(i) || i === chosen ? 1 : lerp(1, 0.28, inFile);
      const hit = marked.includes(i) ? 1 : 0;
      bright[i * 3 + 1] = Math.min(mine, part) * lerp(1, i === chosen ? 0 : 0.35, inside) * lerp(1, 0.25, single) * lerp(1, hit ? 1.25 : 0.28, lit);
      bright[i * 3 + 2] = Math.max(hit * lit, i === chosen ? inFile * (1 - inside) : 0);
    }
    body.look.needsUpdate = true;
    body.material.uniforms.show!.value = 1 - 0.6 * code;
    const rest = 1 - inFile;
    const sorted = smoothstep(gather, 0.6, 1);
    body.material.uniforms.gather!.value = Math.max(gather, smoothstep(s, 0.05, 0.6));
    thread.uniforms.all!.value = Math.max(sorted, smoothstep(s, 0.3, 0.7)) * (o.small ? 0.075 : 0.062) * lerp(1, 0.42, inFolder) * rest * lerp(1, 0.4, lit);
    thread.uniforms.own!.value = 0.11 * inFolder * rest;
    threads.visible = rest > 0.01;
    wires.material.uniforms.grow!.value = smoothstep(s, 2.35, 2.95);
    wires.material.uniforms.show!.value = 0.95 * (1 - 0.9 * inside) * (1 - single);
    wires.mesh.visible = s > 2.35 && s < 4.85;
    inner.points.visible = path.visible = s > 3.3;
    inner.material.uniforms.show!.value = inside * (1 - code);
    orbitLine.opacity = 0.4 * inside * (1 - single);
    own.forEach((d, i) => {
      const it = d.name === story.name;
      inner.look.array.set([d.size * (it ? lerp(1, 0.42, single) : 1), it ? 1 : lerp(1, 0.1, single), it ? inside * (1 - code) : 0], i * 3);
    });
    inner.look.needsUpdate = true;
    ends.forEach((e, i) => {
      const k = smoothstep(single, i * 0.012, 0.6 + i * 0.012);
      p.lerpVectors(centre, e.v, k);
      near.place.setXYZ(i, p.x, p.y, p.z);
    });
    near.place.needsUpdate = true;
    near.material.uniforms.show!.value = single * (1 - code);
    near.points.visible = calls.mesh.visible = single > 0.01 && code < 0.99;
    calls.material.uniforms.grow!.value = single;
    calls.material.uniforms.show!.value = 1 - code;
    // The page comes out of the function and stops in front of the reader.
    sheet.visible = code > 0.005;
    if (sheet.visible) {
      const high = 2 * HOLD * Math.tan(degToRad(VIEW / 2));
      const full = high * (W / H);
      const size = narrow() ? full * 0.94 : Math.min(full * 0.6, high * 0.8 * page.ratio);
      // Undo the shift of the picture: this position is meant in the window.
      const x = narrow() ? 0 : full * 0.5 - size / 2 - full * 0.045 - full * 0.16;
      const y = narrow() ? high * (0.5 - 0.15) - size / page.ratio / 2 - high * 0.1 : -high * 0.02;
      p.set(x, y, -HOLD).applyMatrix4(camera.matrixWorld);
      sheet.position.lerpVectors(centre, p, code);
      qa.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (1 - code) * -1.1);
      sheet.quaternion.copy(q.copy(camera.quaternion).multiply(qa));
      sheet.scale.setScalar(lerp(0.01, size, code));
      sheet.material.opacity = Math.min(1, code * 3);
      (rim.material as THREE.Material).opacity = Math.min(1, code * 3) * 0.9;
    }
  };

  // -- names, as text of the page --------------------------------------------------------------------------------------
  const places = sky.clusters.map((c, i) => ({ c, i })).sort((a, b) => b.c.files.length - a.c.files.length);
  const names = [...tied.keys()].sort((a, b) => needed[b]! - needed[a]!);
  const tell = () => {
    const out: Label[] = [];
    const taken: [number, number, number, number][] = [];
    const px = (v: THREE.Vector3, body: number) => (body * H) / (2 * Math.tan(degToRad(VIEW / 2)) * camera.position.distanceTo(v));
    type Box = [number, number, number, number];
    const free = (b: Box) => b[0] >= 0 && b[2] <= W && (narrow() ? b[3] < H * 0.62 : b[0] > W * 0.36 || b[3] < H * 0.55) && !taken.some((t) => b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1]);
    /** Keeps names off a body. */
    const reserve = (v: THREE.Vector3, body: number) => {
      p.copy(v).project(camera);
      const [x, y, r] = [((p.x + 1) / 2) * W, ((1 - p.y) / 2) * H, px(v, body)];
      if (p.z < 1) taken.push([x - r, y - r, x + r, y + r]);
    };
    const put = (v: THREE.Vector3, text: string, show: number, tone: Label["tone"], side: Label["side"], lift = 0, body = 0, flip = true) => {
      if (show < 0.02 || out.length >= 24) return;
      p.copy(v).project(camera);
      if (p.z > 1 || Math.abs(p.x) > 1.02 || Math.abs(p.y) > 1.02) return;
      const long = text.length * (tone === "place" ? 7.4 : 7.9) + 6;
      const [x, y] = [((p.x + 1) / 2) * W, ((1 - p.y) / 2) * H + lift];
      if (side === 0) {
        const at = clamp(x, long / 2 + 6, W - long / 2 - 6);
        const box: Box = [at - long / 2, y - 11, at + long / 2, y + 11];
        if (!free(box)) return;
        taken.push(box);
        out.push({ text, x: at, y, show, tone, side });
        return;
      }
      // Beside the body, on the other side if there is no room on this one.
      const r = px(v, body);
      for (const to of flip ? [side, -side as 1 | -1] : [side]) {
        const start = x + to * (r + 13);
        const box: Box = to > 0 ? [start, y - 10, start + long, y + 10] : [start - long, y - 10, start, y + 10];
        if (!free(box)) continue;
        taken.push(box);
        out.push({ text, x: x + to * r, y, show, tone, side: to });
        return;
      }
    };
    const lit = flare * (1 - smoothstep(s, 0.5, 1));
    if (lit > 0.02) for (const i of marked) put(at[i]!, data.files[i]![0].split("/").pop()!, lit, "gold", 1, 0, sky.stars[i]!.size * 1.3);
    const over = between(s, 0.55, 0.9, 1.4, 1.7);
    if (over > 0.02) for (const { c } of places.slice(0, o.small ? 8 : 14)) put(middle.set(c.x, c.y * 1.6, c.z + c.radius * 0.6), c.name, over, "place", 0, 12);
    const files = between(s, 2.6, 2.95, 3.25, 3.5);
    if (files > 0.02) {
      for (const i of tied.keys()) reserve(at[i]!, sky.stars[i]!.size);
      put(home, story.file.split("/").pop()!, files, "gold", 1, 0, sky.stars[chosen]!.size * 2.9);
      for (const i of names) put(at[i]!, data.files[i]![0].split("/").slice(-2).join("/"), files, "file", 1, 0, sky.stars[i]!.size);
    }
    const parts = between(s, 3.65, 3.95, 4.2, 4.45);
    if (parts > 0.02) for (const d of own) reserve(d.v, d.size);
    if (parts > 0.02) for (const d of [own.find((x) => x.name === story.name)!, ...own.filter((x) => x.name !== story.name).sort((a, b) => b.size - a.size)]) put(d.v, d.name, parts, d.name === story.name ? "gold" : "part", 1, 0, d.size * (d.name === story.name ? 2.9 : 1));
    const users = between(s, 4.75, 5, 5.2, 5.4);
    if (users > 0.02) {
      put(centre, story.name, users, "gold", 0, o.small ? 54 : 94);
      const test = ends.find((e) => e.is_test && e.i === Math.round((story.above.length + 1) / 2));
      if (test) put(test.v, `${tests} tests`, users, "part", -1, 0, 0.003, false);
      for (const e of ends) if (!e.is_test) put(e.v, e.label, users, "part", e.up ? -1 : 1, 0, 0.003, false);
    }
    o.onFrame(out);
  };

  const render = () => {
    aim();
    pose();
    renderer.render(scene, camera);
    tell();
  };
  const tick = (now: number) => {
    if (!going) return;
    frame = requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - before) / 1000 || 0.016);
    before = now;
    clock += dt;
    if (gather < 1) gather = Math.min(1, gather + dt / 2.6);
    s = THREE.MathUtils.damp(s, goal, 6.5, dt);
    if (Math.abs(s - goal) < 0.0005) s = goal;
    sx = THREE.MathUtils.damp(sx, px, 3, dt);
    sy = THREE.MathUtils.damp(sy, py, 3, dt);
    flare = THREE.MathUtils.damp(flare, marked.length ? 1 : 0, 6, dt);
    for (const x of [thread, wires.material, calls.material]) x.uniforms.time!.value = clock;
    // Fewer pixels when a slow machine falls behind.
    if (dt > 0.024) slow++;
    if (++count >= 90) {
      if (slow > 40 && ratio > 1) {
        ratio = Math.max(1, ratio - 0.35);
        resize();
      }
      slow = count = 0;
    }
    render();
  };
  const resize = () => {
    const r = canvas.getBoundingClientRect();
    W = Math.max(1, r.width);
    H = Math.max(1, r.height);
    renderer.setPixelRatio(Math.min(devicePixelRatio, ratio));
    renderer.setSize(W, H, false);
    for (const x of [wires, calls]) (x.material.uniforms.size!.value as THREE.Vector2).set(W, H);
    if (ready && !going && !dead) render();
  };
  ratio = Math.min(devicePixelRatio, 2);
  resize();
  aim();
  pose();
  // Nothing is drawn before the shaders are ready: the first frame would wait for them, and so would the page.
  for (const x of [sheet, wires.mesh, calls.mesh, near.points, inner.points, path]) x.visible = true;
  await renderer.compileAsync(scene, camera);
  renderer.initTexture(page.map);
  await breathe();
  ready = true;
  render();
  o.onReady();
  return {
    set(v, now) {
      goal = v;
      if (now || o.still || !going) {
        s = v;
        if (ready) render();
      }
    },
    mark(paths) {
      const all = new Set(paths);
      const next = [...data.files.keys()].filter((i) => all.has(data.files[i]![0]));
      if (next.length) marked = next;
      if (o.still || !going) {
        flare = next.length ? 1 : 0;
        if (ready) render();
      }
    },
    pointer(x, y) {
      if (!o.still) [px, py] = [x, y];
    },
    resize,
    run(on) {
      if (on === going) return;
      if (on && o.still) {
        render();
        return;
      }
      going = on;
      if (on) {
        before = performance.now();
        frame = requestAnimationFrame(tick);
      } else cancelAnimationFrame(frame);
    },
    dispose() {
      dead = true;
      going = false;
      cancelAnimationFrame(frame);
      for (const x of junk) x.dispose();
    },
  };
}
