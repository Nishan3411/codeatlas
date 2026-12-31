import * as THREE from "three";
import { heat, type Sky } from "../galaxy";
import type { Colours } from "../colour";
import type { GalaxyData } from "../types";
import { arcs, type Arc } from "./lines";
import { ease, rgb, stage } from "./stage";
import { stars } from "./stars";

export interface Name {
  text: string;
  x: number;
  y: number;
  show: number;
  tone: "place" | "on" | "file" | "gold";
}
export interface Look {
  tests: boolean;
  over: number | null;
  group: number | null;
  /** Files that belong together, in this order. A line joins them. */
  chosen: number[];
  /** The file that the camera flies to. */
  visit: number | null;
  turning: boolean;
  colours: Colours;
}
export interface SkyStage {
  look(next: Look): void;
  turn(dx: number, dy: number, pan: boolean): void;
  zoom(by: number): void;
  reset(): void;
  hit(x: number, y: number): number | null;
  dispose(): void;
}

const { damp, clamp, degToRad } = THREE.MathUtils;
const VIEW = 30;
const TAN = Math.tan(degToRad(VIEW / 2));
const HOME = { yaw: -0.5, pitch: 0.5 };
const NAMES = 26;

/** Every file as a body in space. The more files need it, the higher it stands above its folder. */
export async function skyStage(canvas: HTMLCanvasElement, data: GalaxyData, sky: Sky, first: Look, o: { still: boolean; onNames(list: Name[]): void; onLost(): void }): Promise<SkyStage> {
  let state = first;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(VIEW, 1, 0.1, 4000);
  let [W, H] = [1, 1];
  const world = stage(canvas, {
    frame: (dt, clock) => frame(dt, clock),
    size: (w, h) => {
      [W, H] = [w, h];
      camera.aspect = w / h;
      for (const x of tied) x.material.uniforms.size!.value.set(w, h);
    },
    onLost: o.onLost,
  });
  const { keep } = world;
  const n = data.files.length;
  const needed = data.files.map(() => 0);
  const near = data.files.map(() => new Map<number, "in" | "out">());
  for (const [a, b] of data.links) {
    needed[b]!++;
    near[a]!.set(b, "out");
    if (!near[b]!.has(a)) near[b]!.set(a, "in");
  }
  const most = Math.max(1, ...needed);
  const R = sky.radius;
  const foot = sky.stars.map((s) => new THREE.Vector3(s.x, s.y, s.z));
  const at = sky.stars.map((s, i) => new THREE.Vector3(s.x, s.y + R * 0.3 * Math.sqrt(needed[i]! / most), s.z));
  const big = clamp(R / 26, 0.55, 1.25);

  const body = keep(stars(n));
  body.material.uniforms.wide!.value = R * 1.1;
  sky.stars.forEach((s, i) => {
    at[i]!.toArray(body.place.array, i * 3);
    body.look.array.set([s.size * big * 1.15, 0, 0], i * 3);
  });
  scene.add(body.points);

  const paint = (vertex: string, fragment: string, uniforms: Record<string, THREE.IUniform>) => keep(new THREE.ShaderMaterial({ transparent: true, depthWrite: false, depthTest: false, uniforms, vertexShader: vertex, fragmentShader: fragment }));
  // The ground: rings around the middle, one for every folder, and a stalk from each file down to its folder.
  const ground: number[] = [];
  const faint: number[] = [];
  const circle = (r: number, a: number, on: (c: number, s: number) => [number, number, number], steps: number) => {
    for (let k = 0; k < steps; k++)
      for (const q of [k, k + 1]) {
        const t = (q / steps) * Math.PI * 2;
        ground.push(...on(Math.cos(t) * r, Math.sin(t) * r));
        faint.push(a);
      }
  };
  for (const part of [0.34, 0.68, 1.02]) circle(R * part, 0.32, (x, z) => [x, 0, z], 96);
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    ground.push(Math.cos(a) * R * 0.98, 0, Math.sin(a) * R * 0.98, Math.cos(a) * R * 1.06, 0, Math.sin(a) * R * 1.06);
    faint.push(0.7, 0.7);
  }
  const own = faint.length;
  for (const c of sky.clusters) circle(c.radius, 1, (x, z) => [c.x + x, c.y + z * Math.sin(c.lean), c.z + z * Math.cos(c.lean)], 56);
  const floor = keep(new THREE.BufferGeometry());
  floor.setAttribute("position", new THREE.Float32BufferAttribute(ground, 3));
  const floorA = new THREE.Float32BufferAttribute(faint, 1);
  floor.setAttribute("a", floorA);
  const floorPaint = paint("attribute float a; varying float k; void main() { k = a; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }", "uniform vec3 tint; uniform float show; varying float k; void main() { gl_FragColor = vec4(tint, k * show); }", { tint: { value: new THREE.Vector3() }, show: { value: 0 } });
  const floorLines = new THREE.LineSegments(floor, floorPaint);
  const stalk = keep(new THREE.BufferGeometry());
  const stalkAt = new THREE.BufferAttribute(new Float32Array(n * 6), 3);
  const stalkTint = new THREE.BufferAttribute(new Float32Array(n * 8), 4);
  at.forEach((p, i) => (foot[i]!.toArray(stalkAt.array, i * 6), p.toArray(stalkAt.array, i * 6 + 3)));
  stalk.setAttribute("position", stalkAt);
  stalk.setAttribute("tint", stalkTint);
  const stalkPaint = paint("attribute vec4 tint; varying vec4 k; void main() { k = tint; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }", "uniform float show; varying vec4 k; void main() { gl_FragColor = vec4(k.rgb, k.a * show); }", { show: { value: 0 } });
  const stalks = new THREE.LineSegments(stalk, stalkPaint);

  // Every reference between two files.
  const STEPS = data.links.length > 6000 ? 5 : 9;
  const total = data.links.length * STEPS * 2;
  const webAt = new Float32Array(total * 3);
  const webAbout = new Float32Array(total * 2);
  const middle = new THREE.Vector3();
  const p = new THREE.Vector3();
  let v = 0;
  data.links.forEach(([a, b], i) => {
    const [from, to] = [at[a]!, at[b]!];
    middle.addVectors(from, to).multiplyScalar(0.5).y += from.distanceTo(to) * (sky.stars[a]!.group === sky.stars[b]!.group ? 0.1 : 0.24);
    for (let k = 0; k < STEPS; k++)
      for (const t of [k / STEPS, (k + 1) / STEPS]) {
        p.set(0, 0, 0).addScaledVector(from, (1 - t) * (1 - t)).addScaledVector(middle, 2 * t * (1 - t)).addScaledVector(to, t * t);
        p.toArray(webAt, v * 3);
        webAbout[v * 2] = t;
        webAbout[v * 2 + 1] = (i * 0.618) % 1;
        v++;
      }
  });
  const web = keep(new THREE.BufferGeometry());
  const webLit = new THREE.BufferAttribute(new Float32Array(total).fill(1), 1);
  web.setAttribute("position", new THREE.BufferAttribute(webAt, 3));
  web.setAttribute("about", new THREE.BufferAttribute(webAbout, 2));
  web.setAttribute("lit", webLit);
  const webPaint = paint(
    `attribute vec2 about; attribute float lit; uniform float time; varying float a, w;
     void main() { float d = abs(about.x - fract(time * .07 + about.y)); w = smoothstep(.09, 0., d); a = lit * (.8 + 3.4 * w); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    "uniform vec3 tint, tip; uniform float show; varying float a, w; void main() { gl_FragColor = vec4(mix(tint, tip, w), a * show); }",
    { time: { value: 0 }, show: { value: 0 }, tint: { value: new THREE.Vector3() }, tip: { value: new THREE.Vector3() } },
  );
  const threads = new THREE.LineSegments(web, webPaint);
  for (const x of [floorLines, stalks, threads]) x.frustumCulled = false;
  floorLines.renderOrder = -3;
  threads.renderOrder = -2;
  stalks.renderOrder = -1;
  scene.add(floorLines, threads, stalks);

  // Lines that come and go: those of the file under the pointer, and the one that joins the files of an answer.
  type Tied = ReturnType<typeof arcs> & { goal: number; grown: number };
  const tied: Tied[] = [];
  const tie = (list: Arc[], width: number) => {
    if (!list.length) return;
    const made = Object.assign(arcs(list, 26, width), { goal: 1, grown: o.still ? 1 : 0 });
    (made.material.uniforms.size!.value as THREE.Vector2).set(W, H);
    made.mesh.renderOrder = 2;
    scene.add(made.mesh);
    tied.push(made);
  };
  const loosen = () => {
    for (const x of tied.splice(0)) {
      scene.remove(x.mesh);
      x.dispose();
    }
  };

  const goal = { ...HOME, zoom: 1, x: 0, y: 0 };
  const view = { ...goal };
  const look = new THREE.Vector3();
  const lookGoal = new THREE.Vector3();
  let [far, farGoal, gather, age, idle, begun] = [R * 4, R * 4, o.still ? 1 : 0, 0, 0, false];
  const lit = new Float32Array(n);
  const aimed = new Float32Array(n);
  const mark = new Float32Array(n);
  let settle = 1;

  const restyle = () => {
    const c = state.colours;
    world.renderer.setClearColor(new THREE.Color(...rgb(c.sky)));
    const theme = c.dark ? "dark" : "light";
    for (let i = 0; i < n; i++) {
      const hue = rgb(heat(needed[i]!, most, theme));
      body.tint.array.set(hue, i * 3);
      for (const [q, a] of [[0, 0.05], [1, 0.55]] as const) stalkTint.array.set([...hue, a], (i * 2 + q) * 4);
    }
    body.tint.needsUpdate = stalkTint.needsUpdate = true;
    body.material.uniforms.glow!.value = c.dark ? 1 : 0.28;
    (floorPaint.uniforms.tint!.value as THREE.Vector3).set(...rgb(c.dark ? "#3a5277" : "#9db0cb"));
    (webPaint.uniforms.tint!.value as THREE.Vector3).fromArray(c.dark ? [0.36, 0.55, 0.86] : [0.2, 0.36, 0.62]);
    (webPaint.uniforms.tip!.value as THREE.Vector3).fromArray(c.dark ? [0.86, 0.92, 1] : [0.02, 0.2, 0.6]);
    webPaint.blending = c.dark ? THREE.AdditiveBlending : THREE.NormalBlending;
    webPaint.needsUpdate = true;
  };
  const shown = (i: number) => state.tests || !data.files[i]!.is_test;
  const apply = (before: Look | null) => {
    const { over, group, chosen, colours } = state;
    if (!before || before.colours !== colours) restyle();
    const any = new Set(chosen);
    for (let i = 0; i < n; i++) {
      const on = over !== null ? i === over || near[over]!.has(i) : group !== null ? sky.stars[i]!.group === group : any.size ? any.has(i) : true;
      aimed[i] = shown(i) ? (on ? 1 : colours.dark ? 0.24 : 0.2) : 0;
      mark[i] = i === over || any.has(i) || i === state.visit ? 1 : 0;
    }
    data.links.forEach(([a, b], i) => {
      const own = group === null || sky.stars[a]!.group === group || sky.stars[b]!.group === group;
      const value = shown(a) && shown(b) ? (over !== null ? 0.25 : group !== null ? (own ? 2.4 : 0.12) : any.size ? 0.3 : 1) : 0;
      webLit.array.fill(value, i * STEPS * 2, (i + 1) * STEPS * 2);
    });
    webLit.needsUpdate = true;
    sky.clusters.forEach((c, i) => floorA.array.fill(c.files.some(shown) ? (group === i ? 2.2 : 1) : 0, own + i * 112, own + (i + 1) * 112));
    floorA.needsUpdate = true;
    if (!before || before.over !== over || before.chosen !== chosen || before.colours !== colours || before.tests !== state.tests) {
      loosen();
      const [gold, blue] = [rgb(colours.gold), rgb(colours.blue)];
      if (chosen.length > 1) tie(chosen.slice(1).map((to, i) => ({ from: at[chosen[i]!]!, to: at[to]!, style: 0, colour: gold, bow: 0.2 })), 2);
      if (over !== null) tie([...near[over]!].filter(([i]) => shown(i)).map(([i, way]) => (way === "in" ? { from: at[i]!, to: at[over]!, style: 0, colour: gold, bow: 0.2 } : { from: at[over]!, to: at[i]!, style: 0, colour: blue, bow: 0.2 })), 1.6);
    }
    // Another answer or another goal: look at it from the start.
    if (before && (before.visit !== state.visit || before.chosen !== chosen)) Object.assign(goal, { zoom: 1, x: 0, y: 0 });
    settle = 1;
    world.wake();
  };

  const side = new THREE.Vector3();
  const up = new THREE.Vector3();
  const out = new THREE.Vector3();
  /** The distance from which everything that matters just fits, and the middle of it. */
  const fit = () => {
    const { visit, chosen } = state;
    if (visit !== null) {
      lookGoal.copy(at[visit]!);
      farGoal = Math.max(9, R * 0.75);
      return;
    }
    const points: [THREE.Vector3, number][] = chosen.length ? chosen.map((i) => [at[i]!, R * 0.16]) : sky.clusters.filter((c) => c.files.some(shown)).map((c) => [middle.set(c.x, c.y + 0.6, c.z).clone(), c.radius]);
    if (!points.length) return;
    let [l, r, b, t] = [1e9, -1e9, 1e9, -1e9];
    for (const [q, size] of points) {
      const [x, y] = [q.dot(side), q.dot(up)];
      [l, r, b, t] = [Math.min(l, x - size), Math.max(r, x + size), Math.min(b, y - size * Math.sin(view.pitch)), Math.max(t, y + size * Math.sin(view.pitch))];
    }
    const [cx, cy] = [(l + r) / 2, (b + t) / 2];
    lookGoal.set(0, 0, 0).addScaledVector(side, cx).addScaledVector(up, cy);
    let need = 6;
    const wide = TAN * camera.aspect * 0.9;
    for (const [q, size] of points) {
      const z = q.dot(out);
      need = Math.max(need, z + (Math.abs(q.dot(side) - cx) + size) / wide, z + (Math.abs(q.dot(up) - cy) + size * 0.7) / (TAN * 0.84));
    }
    farGoal = need;
  };

  const frame = (dt: number, clock: number): boolean => {
    age += dt;
    idle += dt;
    if (gather < 1) gather = Math.min(1, gather + dt / 1.9);
    const drift = state.turning && !o.still && state.over === null && idle > 0.6;
    if (drift) goal.yaw += dt * 0.055;
    const soft = (a: number, b: number, speed: number) => (o.still ? b : damp(a, b, speed, dt));
    for (const key of ["yaw", "pitch", "zoom", "x", "y"] as const) view[key] = soft(view[key], goal[key], 7);
    out.set(Math.sin(-view.yaw) * Math.cos(view.pitch), Math.sin(view.pitch), Math.cos(-view.yaw) * Math.cos(view.pitch));
    side.set(Math.cos(-view.yaw), 0, -Math.sin(-view.yaw));
    up.crossVectors(out, side);
    fit();
    if (!begun) {
      look.copy(lookGoal);
      far = farGoal * (o.still ? 1 : 1.5);
      begun = true;
    }
    far = soft(far, farGoal, 3.2);
    look.set(soft(look.x, lookGoal.x, 3.6), soft(look.y, lookGoal.y, 3.6), soft(look.z, lookGoal.z, 3.6));
    const d = far / view.zoom;
    const px = (2 * d * TAN) / H;
    camera.position.copy(look).addScaledVector(side, -view.x * px).addScaledVector(up, view.y * px);
    p.copy(camera.position);
    camera.position.addScaledVector(out, d);
    camera.lookAt(p);
    camera.near = d * 0.02;
    camera.far = d + R * 6;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    const arrived = ease((gather - 0.55) / 0.45);
    body.material.uniforms.gather!.value = gather;
    body.material.uniforms.scale!.value = (H * world.renderer.getPixelRatio()) / (2 * TAN);
    body.material.uniforms.ratio!.value = world.renderer.getPixelRatio();
    floorPaint.uniforms.show!.value = arrived * 0.8;
    stalkPaint.uniforms.show!.value = arrived * (state.over !== null || state.chosen.length ? 0.4 : 1);
    webPaint.uniforms.time!.value = clock;
    webPaint.uniforms.show!.value = arrived * Math.min(0.24, (state.colours.dark ? 4.4 : 5.5) / Math.sqrt(data.links.length + 1));
    if (settle > 0) {
      settle -= dt;
      for (let i = 0; i < n; i++) {
        lit[i] = o.still || settle <= 0 ? aimed[i]! : damp(lit[i]!, aimed[i]!, 9, dt);
        body.look.array[i * 3 + 1] = lit[i]!;
        body.look.array[i * 3 + 2] = o.still || settle <= 0 ? mark[i]! : damp(body.look.array[i * 3 + 2]!, mark[i]!, 9, dt);
      }
      body.look.needsUpdate = true;
    }
    let growing = false;
    for (const x of tied) {
      x.grown = o.still ? 1 : Math.min(1, x.grown + dt / 0.7);
      growing ||= x.grown < 1;
      x.material.uniforms.grow!.value = ease(x.grown) * arrived;
      x.material.uniforms.time!.value = clock;
    }
    world.renderer.render(scene, camera);
    o.onNames(tell(arrived));
    const moving = Math.abs(far - farGoal) > farGoal * 0.001 || look.distanceToSquared(lookGoal) > 1e-5 || Math.abs(view.yaw - goal.yaw) + Math.abs(view.pitch - goal.pitch) + Math.abs(view.zoom - goal.zoom) > 0.0005 || Math.abs(view.x - goal.x) + Math.abs(view.y - goal.y) > 0.2;
    return !o.still && (gather < 1 || settle > 0 || growing || drift || moving || (state.turning && idle < 1));
  };

  const spot = new THREE.Vector3();
  const place = (q: THREE.Vector3) => {
    spot.copy(q).project(camera);
    return { x: ((spot.x + 1) / 2) * W, y: ((1 - spot.y) / 2) * H, ok: spot.z < 1 };
  };
  const order = sky.clusters.map((c, i) => ({ c, i })).sort((a, b) => b.c.files.length - a.c.files.length);
  const tell = (arrived: number): Name[] => {
    const list: Name[] = [];
    const taken: [number, number, number][] = [];
    const put = (q: THREE.Vector3, text: string, tone: Name["tone"], drop: number, must = false) => {
      if (list.length >= NAMES) return;
      const s = place(q);
      const half = text.length * 3.9 + 5;
      const x = clamp(s.x, half + 4, W - half - 4);
      const y = s.y + drop;
      if (!s.ok || Math.abs(x - s.x) > half || y < 12 || y > H - 12 || (!must && taken.some(([tx, ty, tw]) => Math.abs(tx - x) < tw + half && Math.abs(ty - y) < 18))) return;
      taken.push([x, y, half]);
      list.push({ text, x, y, show: arrived, tone });
    };
    const file = (i: number) => data.files[i]!.path.split("/").pop()!;
    const { over, visit, chosen, group } = state;
    if (over !== null) {
      put(at[over]!, file(over), "gold", -22, true);
      for (const [i] of [...near[over]!].sort((a, b) => needed[b[0]]! - needed[a[0]]!).slice(0, 12)) if (shown(i)) put(at[i]!, file(i), "file", -16);
      return list;
    }
    if (visit !== null) put(at[visit]!, file(visit), "gold", -24, true);
    for (const i of chosen) put(at[i]!, file(i), "gold", -20);
    if (!chosen.length || visit !== null)
      for (const { c, i } of order) if (c.files.some(shown)) put(middle.set(c.x, c.y, c.z).addScaledVector(out.clone().setY(0).normalize(), c.radius), c.name, i === group ? "on" : "place", 13);
    return list;
  };

  apply(null);
  body.look.needsUpdate = true;
  await world.open(scene, camera);
  world.wake();
  return {
    look(next) {
      const before = state;
      state = next;
      if (before.turning !== next.turning) idle = 1;
      apply(before);
    },
    turn(dx, dy, pan) {
      idle = 0;
      if (pan) {
        goal.x += dx;
        goal.y += dy;
      } else {
        goal.yaw += dx * 0.006;
        goal.pitch = clamp(goal.pitch + dy * 0.005, 0.1, 1.5);
      }
      world.wake();
    },
    zoom(by) {
      goal.zoom = clamp(goal.zoom * by, 0.5, 12);
      idle = 0;
      world.wake();
    },
    reset() {
      Object.assign(goal, HOME, { zoom: 1, x: 0, y: 0, yaw: HOME.yaw + Math.round((view.yaw - HOME.yaw) / (Math.PI * 2)) * Math.PI * 2 });
      idle = 0;
      world.wake();
    },
    hit(x, y) {
      let [best, close] = [-1, 1e9];
      const scale = H / (2 * TAN);
      for (let i = 0; i < n; i++) {
        if (!shown(i)) continue;
        const s = place(at[i]!);
        if (!s.ok) continue;
        const r = (sky.stars[i]!.size * big * scale) / camera.position.distanceTo(at[i]!);
        const away = Math.hypot(s.x - x, s.y - y) - r;
        if (away < 9 && away < close) [best, close] = [i, away];
      }
      return best < 0 ? null : best;
    },
    dispose() {
      loosen();
      world.dispose();
    },
  };
}
