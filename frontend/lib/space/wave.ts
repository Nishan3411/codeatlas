import * as THREE from "three";
import type { Colours } from "../colour";
import type { Confidence } from "../types";
import { arcs, type Arc } from "./lines";
import { rgb, stage } from "./stage";

export interface Buoy {
  path: string;
  depth: number;
  test: boolean;
  confidence: Confidence;
}
export interface Tag {
  text: string;
  x: number;
  y: number;
  on: boolean;
}
export interface WaveStage {
  set(files: Buoy[]): void;
  /** Lets the change fall into the water once more. */
  drop(): void;
  over(path: string | null): void;
  colours(next: Colours): void;
  turn(dx: number, dy: number): void;
  hit(x: number, y: number): string | null;
  dispose(): void;
}

const { damp, clamp, degToRad, smoothstep } = THREE.MathUtils;
const VIEW = 28;
const TAN = Math.tan(degToRad(VIEW / 2));
const EDGE = 1.16;
const SPEED = 0.34;
const STYLE = { exact: 0, import: 1, name: 2 };
/** The height of the water at a distance from the middle, when the front of the wave is at another. The shader has the same line. */
const water = (r: number, front: number) => {
  const d = r - front;
  return d > 0.12 ? 0 : 0.12 * Math.cos(d * 30) * Math.exp(-(d < 0 ? d * d * 9 : d * d * 160)) * (1 - 0.45 * r);
};

/** A change falls into still water. The wave runs outward, and lifts one ring of files after the other. */
export async function waveStage(canvas: HTMLCanvasElement, first: Buoy[], paint: Colours, o: { still: boolean; onTags(list: Tag[]): void; onLost(): void }): Promise<WaveStage> {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(VIEW, 1, 0.05, 30);
  let [W, H] = [1, 1];
  let spokes: ReturnType<typeof arcs> | null = null;
  const world = stage(canvas, {
    frame: (dt, clock) => frame(dt, clock),
    size: (w, h) => {
      [W, H] = [w, h];
      camera.aspect = w / h;
      (spokes?.material.uniforms.size!.value as THREE.Vector2 | undefined)?.set(w, h);
    },
    onLost: o.onLost,
  });
  const { keep } = world;

  // -- the water ----------------------------------------------------------------------------------------------------
  const net: number[] = [];
  const line = (a: [number, number], b: [number, number]) => net.push(a[0], 0, a[1], b[0], 0, b[1]);
  const CIRCLES = 34;
  for (let c = 1; c <= CIRCLES; c++) {
    const r = (c / CIRCLES) * EDGE;
    const steps = 40 + c * 3;
    for (let k = 0; k < steps; k++) line([Math.cos((k / steps) * Math.PI * 2) * r, Math.sin((k / steps) * Math.PI * 2) * r], [Math.cos(((k + 1) / steps) * Math.PI * 2) * r, Math.sin(((k + 1) / steps) * Math.PI * 2) * r]);
  }
  const mesh = keep(new THREE.BufferGeometry());
  mesh.setAttribute("position", new THREE.Float32BufferAttribute(net, 3));
  const wet = keep(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      uniforms: { front: { value: 9 }, tint: { value: new THREE.Vector3() }, tip: { value: new THREE.Vector3() }, rings: { value: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, many: { value: 0 } },
      vertexShader: `uniform float front; varying float r, h;
        void main() { vec3 p = position; r = length(p.xz); float d = r - front; h = d > .12 ? 0. : cos(d * 30.) * exp(-(d < 0. ? d * d * 9. : d * d * 160.)) * (1. - .45 * r); p.y += h * .12; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.); }`,
      fragmentShader: `uniform vec3 tint, tip; varying float r, h;
        void main() { float edge = smoothstep(${EDGE.toFixed(2)}, .8, r); gl_FragColor = vec4(mix(tint, tip, clamp(h * 1.2, 0., 1.)), edge * (.42 + .58 * clamp(abs(h) * 1.4, 0., 1.))); }`,
    }),
  );
  const sea = new THREE.LineSegments(mesh, wet);
  sea.frustumCulled = false;
  // One clear line for each step away.
  const bandAt = new THREE.BufferAttribute(new Float32Array(12 * 128 * 6), 3);
  const band = keep(new THREE.BufferGeometry());
  band.setAttribute("position", bandAt);
  const bandPaint = keep(wet.clone());
  bandPaint.uniforms.front = wet.uniforms.front!;
  bandPaint.fragmentShader = "uniform vec3 tint; void main() { gl_FragColor = vec4(tint, .9); }";
  const bands = new THREE.LineSegments(band, bandPaint);
  bands.frustumCulled = false;
  scene.add(sea, bands);

  // -- the files ------------------------------------------------------------------------------------------------------
  const MOST = 260;
  const geometry = keep(new THREE.BufferGeometry());
  const place = new THREE.BufferAttribute(new Float32Array(MOST * 3), 3);
  const look = new THREE.BufferAttribute(new Float32Array(MOST * 4), 4); // size, hollow, flare, shown
  const tint = new THREE.BufferAttribute(new Float32Array(MOST * 3), 3);
  geometry.setAttribute("position", place);
  geometry.setAttribute("look", look);
  geometry.setAttribute("tint", tint);
  const body = keep(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      uniforms: { scale: { value: 1 }, ratio: { value: 1 }, back: { value: new THREE.Vector3() }, glow: { value: 1 } },
      vertexShader: `attribute vec4 look; attribute vec3 tint; uniform float scale, ratio; varying vec3 hue; varying vec4 k;
        void main() { vec4 p = modelViewMatrix * vec4(position, 1.); float r = max(look.x * (1. + look.z * .5) * scale / -p.z, 1.5 * ratio) * look.w; hue = tint; k = vec4(r, look.yzw); gl_PointSize = r * 6.; gl_Position = projectionMatrix * p; if (look.w < .01) gl_Position = vec4(2., 2., 2., 1.); }`,
      fragmentShader: `uniform vec3 back; uniform float ratio, glow; varying vec3 hue; varying vec4 k;
        void main() {
          vec2 q = (gl_PointCoord - .5) * 6.; float d = length(q), soft = 1.3 / max(k.x, 1.);
          float core = smoothstep(1. + soft, 1. - soft, d), hole = k.y * smoothstep(.62 + soft, .62 - soft, d);
          vec3 n = vec3(q.x, -q.y, sqrt(max(0., 1. - d * d))); float lit = .55 + .6 * max(0., dot(n, normalize(vec3(-.5, .7, .6))));
          float halo = pow(max(0., 1. - d / 3.), 2.4) * (.16 + .75 * k.z) * glow;
          vec3 c = mix(hue, mix(hue * mix(1., lit, step(k.y, .5)), back, hole), core); float a = max(core, halo); if (a < .004) discard; gl_FragColor = vec4(c, a * min(1., k.w * 1.5));
        }`,
    }),
  );
  const bodies = new THREE.Points(geometry, body);
  bodies.frustumCulled = false;
  bodies.renderOrder = 3;
  scene.add(bodies);

  interface Float extends Buoy {
    r: number;
    a: number;
    /** Where it is on its way to that place. */
    now: { r: number; a: number };
    shown: number;
    flare: number;
  }
  let floats: Float[] = [];
  let depths: number[] = [];
  let hue = paint;
  let aim: string | null = null;
  let [front, fall, reach, begun] = [o.still ? 9 : 0, o.still ? 1 : 0, 1, false];
  const goal = { yaw: 0.5, pitch: 0.62 };
  const view = { ...goal };
  /** The radius of each step. A step with many files gets a wider ring. */
  let radii: number[] = [];

  const respoke = () => {
    if (spokes) {
      scene.remove(spokes.mesh);
      spokes.dispose();
    }
    const at = (r: number, a: number) => new THREE.Vector3(Math.cos(a) * r, 0.002, Math.sin(a) * r);
    // From the ring before to the file: how sure this step is.
    const list = floats.map((f): Arc => ({ from: at(Math.max(0.05, (radii[depths.indexOf(f.depth) - 1] ?? 0) + 0.02), f.a), to: at(f.r, f.a), style: STYLE[f.confidence], colour: rgb(f.test ? hue.teal : hue.blue), bow: 0 }));
    spokes = list.length ? arcs(list, 6, 1.2) : null;
    if (!spokes) return;
    (spokes.material.uniforms.size!.value as THREE.Vector2).set(W, H);
    spokes.mesh.renderOrder = 1;
    scene.add(spokes.mesh);
  };
  const colour = () => {
    world.renderer.setClearColor(new THREE.Color(...rgb(hue.sky)));
    wet.uniforms.tint!.value.fromArray(rgb(hue.dark ? "#2d456b" : "#a9bad1"));
    wet.uniforms.tip!.value.fromArray(rgb(hue.dark ? "#cfe2ff" : "#1b5cc0"));
    bandPaint.uniforms.tint!.value = new THREE.Vector3(...rgb(hue.dark ? "#4a6897" : "#7f94b3"));
    body.uniforms.back!.value.fromArray(rgb(hue.sky));
    body.uniforms.glow!.value = hue.dark ? 1 : 0.4;
    floats.forEach((f, i) => tint.array.set(rgb(f.test ? hue.teal : hue.blue), (i + 1) * 3));
    tint.array.set(rgb(hue.gold), 0);
    tint.needsUpdate = true;
    respoke();
  };
  const arrange = (files: Buoy[]) => {
    const old = new Map(floats.map((f) => [f.path, f]));
    depths = [...new Set(files.map((f) => f.depth))].sort((a, b) => a - b).slice(0, 12);
    const wide = depths.map((d) => 1 + Math.min(2.4, files.filter((f) => f.depth === d).length / 26));
    const all = wide.reduce((a, b) => a + b, 0) || 1;
    let sum = 0;
    radii = wide.map((w) => (sum += w) / all);
    floats = depths.flatMap((depth, ring) => {
      const here = files.filter((f) => f.depth === depth);
      const r = radii[ring]!;
      const gap = r - (radii[ring - 1] ?? 0);
      const lanes = Math.max(1, Math.min(6, Math.ceil(here.length / ((2 * Math.PI * r) / 0.085))));
      return here.map((f, i) => {
        const own = r - (i % lanes) * Math.min(0.065, (gap * 0.72) / lanes);
        const a = (i / here.length) * Math.PI * 2 + ring * 0.7 + 0.35;
        const was = old.get(f.path);
        return { ...f, r: own, a, now: was ? was.now : { r: own, a }, shown: was?.shown ?? (o.still ? 1 : 0), flare: 0 };
      });
    }).slice(0, MOST - 1);
    bandAt.array.fill(0);
    depths.forEach((_, ring) => {
      const r = radii[ring]!;
      for (let k = 0; k < 128; k++) for (const q of [0, 1]) bandAt.array.set([Math.cos(((k + q) / 128) * Math.PI * 2) * r, 0.001, Math.sin(((k + q) / 128) * Math.PI * 2) * r], (ring * 128 + k) * 6 + q * 3);
    });
    bandAt.needsUpdate = true;
    geometry.setDrawRange(0, floats.length + 1);
    // Nothing is left of those already seen when hardly any of them stays: that is another change.
    const kept = floats.filter((f) => old.has(f.path)).length;
    const further = kept > floats.length * 0.5 || (kept > 0 && kept === old.size);
    if (!o.still) {
      if (further && begun) front = Math.max(0, Math.min(front, Math.max(0, ...floats.filter((f) => old.has(f.path)).map((f) => f.r)) - 0.05));
      else [front, fall] = [0, 0];
    }
    if (!further) for (const f of floats) f.shown = o.still ? 1 : 0;
    colour();
    world.wake();
  };

  const p = new THREE.Vector3();
  const project = (x: number, y: number, z: number) => {
    p.set(x, y, z).project(camera);
    return { x: ((p.x + 1) / 2) * W, y: ((1 - p.y) / 2) * H };
  };
  const frame = (dt: number, clock: number): boolean => {
    begun = true;
    if (fall < 1) fall = Math.min(1, fall + dt / 0.55);
    else if (front < 9) front += dt * SPEED * (front > EDGE ? 1.6 : 1);
    if (front > 2.6) front = 9;
    let busy = fall < 1 || front < 9;
    for (const key of ["yaw", "pitch"] as const) {
      view[key] = o.still ? goal[key] : damp(view[key], goal[key], 7, dt);
      busy ||= Math.abs(view[key] - goal[key]) > 0.0005;
    }
    if (front < 9 && !o.still) goal.yaw += dt * 0.05;
    // The far side is smaller, so the middle of the picture lies a little behind the middle of the water.
    const d = Math.max((1.12 + 0.1) / (TAN * camera.aspect), (1.05 * Math.sin(view.pitch) + 0.22) / TAN) + 0.35;
    reach = d;
    camera.position.set(Math.sin(view.yaw) * Math.cos(view.pitch) * d, Math.sin(view.pitch) * d, Math.cos(view.yaw) * Math.cos(view.pitch) * d);
    camera.lookAt(0, 0.02, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    wet.uniforms.front!.value = fall < 1 ? -9 : front;
    body.uniforms.scale!.value = (H * world.renderer.getPixelRatio()) / (2 * TAN);
    body.uniforms.ratio!.value = world.renderer.getPixelRatio();
    // The change itself: it falls, dips, and comes to rest.
    const dip = front < 9 ? -0.06 * Math.exp(-front * 7) * Math.cos(front * 26) : 0;
    place.setXYZ(0, 0, fall < 1 ? 0.9 * (1 - fall * fall) + 0.03 : 0.03 + dip, 0);
    look.array.set([0.036, 0, fall < 1 ? 0.6 : 0.35 + Math.exp(-front * 4) * 0.8, 1], 0);
    let furthest = 0;
    floats.forEach((f, i) => {
      const met = fall >= 1 && front > f.r - 0.02;
      if (met && f.shown === 0) f.flare = 1;
      const to = met || f.shown > 0.5 || o.still ? 1 : 0;
      f.shown = o.still ? 1 : damp(f.shown, to, 9, dt);
      if (to && f.shown > 0.995) f.shown = 1;
      f.flare = damp(f.flare, f.path === aim ? 1 : 0, 3.2, dt);
      if (o.still) f.flare = f.path === aim ? 1 : 0;
      f.now.r = o.still ? f.r : damp(f.now.r, f.r, 6, dt);
      f.now.a = o.still ? f.a : damp(f.now.a, f.a, 6, dt);
      busy ||= (f.shown > 0 && f.shown < 1 && to === 1) || Math.abs(f.now.r - f.r) > 0.001 || Math.abs(f.flare - (f.path === aim ? 1 : 0)) > 0.01;
      const lift = f.shown * (fall < 1 ? 0 : water(f.now.r, front)) + 0.016;
      place.setXYZ(i + 1, Math.cos(f.now.a) * f.now.r, lift, Math.sin(f.now.a) * f.now.r);
      look.array.set([0.0155, f.test ? 1 : 0, f.flare, f.shown], (i + 1) * 4);
      if (f.shown > 0.3) furthest = Math.max(furthest, f.r);
    });
    place.needsUpdate = look.needsUpdate = true;
    if (spokes) {
      spokes.material.uniforms.grow!.value = o.still ? 1 : smoothstep(front, 0.05, 1.02);
      spokes.material.uniforms.show!.value = 0.8;
      spokes.material.uniforms.time!.value = clock;
    }
    world.renderer.render(scene, camera);
    const tags: Tag[] = depths.map((depth, ring) => {
      const r = radii[ring]!;
      return { text: depth === 1 ? "direct" : `${depth} steps`, ...project(Math.sin(view.yaw) * r, 0, Math.cos(view.yaw) * r), on: false };
    });
    const i = floats.findIndex((f) => f.path === aim);
    if (i >= 0) {
      const s = project(place.getX(i + 1), place.getY(i + 1), place.getZ(i + 1));
      tags.push({ text: aim!.split("/").pop()!, x: s.x, y: s.y - 22, on: true });
    }
    o.onTags(tags);
    return !o.still && busy;
  };

  arrange(first);
  await world.open(scene, camera);
  world.wake();
  return {
    set: arrange,
    drop() {
      if (o.still) return;
      [front, fall] = [0, 0];
      world.wake();
    },
    over(path) {
      aim = path;
      world.wake();
    },
    colours(next) {
      hue = next;
      colour();
      world.wake();
    },
    turn(dx, dy) {
      goal.yaw -= dx * 0.007;
      goal.pitch = clamp(goal.pitch + dy * 0.005, 0.22, 1.45);
      world.wake();
    },
    hit(x, y) {
      let [best, close] = ["", 13];
      floats.forEach((f, i) => {
        const s = project(place.getX(i + 1), place.getY(i + 1), place.getZ(i + 1));
        const away = Math.hypot(s.x - x, s.y - y) - (0.0155 * H) / (2 * TAN * reach);
        if (f.shown > 0.3 && away < close) [best, close] = [f.path, away];
      });
      return best || null;
    },
    dispose() {
      spokes?.dispose();
      world.dispose();
    },
  };
}
