import * as THREE from "three";
import type { Colours } from "@/lib/colour";
import { rgb, stage } from "@/lib/space/stage";

export interface Bank {
  /** 0 solid, 1 dashed, 2 dotted */
  style: number;
  right: boolean[];
}
export interface Strings {
  /** Where each string stands, in pixels of the canvas. */
  place(at: { x: number; top: number; bottom: number }[]): void;
  pluck(i: number, force?: number): void;
  choose(i: number): void;
  /** Tightens all of them from left to right. The wrong ones break. */
  play(): void;
  dispose(): void;
}
const { damp, degToRad } = THREE.MathUtils;
const VIEW = 24;
const PARTS = 28;

/**
 * Each judged reference is a string between two bars. A right one sounds when it is touched, a wrong one has snapped.
 * At a depth of zero one unit is one pixel, so the buttons of the page lie exactly over the strings.
 */
export async function strings(canvas: HTMLCanvasElement, banks: Bank[], colours: Colours, o: { still: boolean; onLost(): void }): Promise<Strings> {
  const all = banks.flatMap((b, bank) => b.right.map((right, i) => ({ bank, style: b.style, right, i, of: b.right.length })));
  const n = all.length;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(VIEW, 1, 10, 9000);
  let [W, H] = [1, 1];
  const world = stage(canvas, {
    frame: (dt) => frame(dt),
    size: (w, h) => {
      [W, H] = [w, h];
      paint.uniforms.size!.value.set(w, h);
    },
    onLost: o.onLost,
  });
  // Two halves for every string. Those of a right one meet in the middle.
  const count = n * 2 * (PARTS + 1) * 2;
  const id = new Float32Array(count * 4);
  const own = new THREE.BufferAttribute(new Float32Array(count * 4), 4); // x, top, bottom, broken
  const move = new THREE.BufferAttribute(new Float32Array(count * 4), 4); // swing, tight, chosen, phase
  const kind = new Float32Array(count * 4);
  const index: number[] = [];
  let v = 0;
  const from: number[] = [];
  all.forEach((s, k) => {
    from.push(v);
    for (const half of [0, 1])
      for (let q = 0; q <= PARTS; q++)
        for (const side of [-1, 1]) {
          id.set([q / PARTS, half, side, ((k * 0.618) % 1) * 2 - 1], v * 4);
          kind.set([...rgb(s.right ? colours.blue : colours.gold), s.style], v * 4);
          if (q < PARTS && side < 0) index.push(v, v + 1, v + 2, v + 2, v + 1, v + 3);
          v++;
        }
  });
  const each = v / n;
  const geometry = world.keep(new THREE.BufferGeometry());
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute("id", new THREE.BufferAttribute(id, 4));
  geometry.setAttribute("own", own);
  geometry.setAttribute("move", move);
  geometry.setAttribute("kind", new THREE.BufferAttribute(kind, 4));
  geometry.setIndex(index);
  const paint = world.keep(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
      uniforms: { size: { value: new THREE.Vector2(1, 1) }, width: { value: Math.min(2.6, 1.7) }, ink: { value: new THREE.Vector3(...rgb(colours.ink)) } },
      vertexShader: `attribute vec4 id, own, move, kind; uniform vec2 size; uniform float width; varying vec4 hue; varying vec3 k;
        const float LEAN = 130.;
        vec3 on(float t) {
          float high = own.y - own.z, u = id.y < .5 ? t * .5 : 1. - t * .5; vec3 p = vec3(own.x, own.y - u * high, mix(-LEAN, LEAN, u));
          p.x += move.x * sin(3.1416 * u) * 9. * (1. - own.w); p.z += move.x * sin(6.2832 * u) * 14. * (1. - own.w);
          // A broken half hangs from its end, curls, and swings.
          float loose = t * t * own.w, turn = id.w * 1.4 + move.w * .5 + (id.y > .5 ? 2. : 0.);
          p.x += loose * (22. * sin(turn + t * 2.2) + move.x * 22.); p.z += loose * 60. * cos(turn);
          p.y += id.y < .5 ? high * (.5 * t - .38 * t) * own.w * .6 : -high * (.5 * t - .22 * sin(t * 2.2)) * own.w * .92;
          return p;
        }
        vec4 clip(float t) { return projectionMatrix * modelViewMatrix * vec4(on(t), 1.); }
        void main() {
          vec4 p = clip(id.x), a = clip(max(0., id.x - .02)), b = clip(min(1., id.x + .02)); vec2 d = (b.xy / b.w - a.xy / a.w) * size; d = length(d) > .001 ? normalize(d) : vec2(0., 1.);
          float w = width * (1. + move.z * .9 + min(1., abs(move.x)) * .35); p.xy += vec2(-d.y, d.x) * id.z * w / size * p.w;
          float u = id.y < .5 ? id.x * .5 : 1. - id.x * .5; hue = kind; k = vec3(u * (own.y - own.z), move.y, max(move.z, min(1., abs(move.x)) * .7)); gl_Position = p;
          if (move.y < .01) gl_Position = vec4(2., 2., 2., 1.);
        }`,
      fragmentShader: `uniform vec3 ink; varying vec4 hue; varying vec3 k;
        void main() { if (hue.a > 1.5) { if (fract(k.x / 8.) > .4) discard; } else if (hue.a > .5) { if (fract(k.x / 15.) > .66) discard; } gl_FragColor = vec4(mix(hue.rgb, ink, k.z * .7), k.y); }`,
    }),
  );
  const mesh = new THREE.Mesh(geometry, paint);
  mesh.frustumCulled = false;
  scene.add(mesh);
  // The bars that hold them: one behind and above, one in front and below.
  const wood = world.keep(new THREE.MeshLambertMaterial({ color: new THREE.Color(...rgb(colours.dark ? "#5b7196" : "#7f94b3")) }));
  const round = world.keep(new THREE.CylinderGeometry(3.2, 3.2, 1, 12).rotateZ(Math.PI / 2));
  // On a phone a group stands in two rows.
  const bars = Array.from({ length: banks.length * 4 }, () => new THREE.Mesh(round, wood));
  const sun = new THREE.DirectionalLight(0xffffff, 2.6);
  sun.position.set(-0.4, 1, 0.7);
  scene.add(...bars, sun, new THREE.AmbientLight(0xffffff, 0.7));

  const state = all.map(() => ({ x: 0, top: 0, bottom: 0, swing: 0, speed: 0, broken: 0, tight: o.still ? 1 : 0, on: 0 }));
  let [chosen, clock, started, ready] = [-1, 0, o.still ? 99 : -1, false];
  const frame = (dt: number): boolean => {
    clock += dt;
    if (started >= 0) started += dt;
    const far = H / 2 / Math.tan(degToRad(VIEW / 2));
    camera.aspect = W / H;
    camera.position.set(W / 2, -H / 2, far);
    camera.updateProjectionMatrix();
    let busy = started >= 0 && started < 2.6;
    all.forEach((s, k) => {
      const e = state[k]!;
      const due = (s.i / s.of) * 1.1 + s.bank * 0.16;
      if (e.tight === 0 && started > due) {
        e.tight = 0.02;
        e.speed += 26;
      }
      if (e.tight > 0 && e.tight < 1) e.tight = Math.min(1, e.tight + dt * 4);
      // Tight for a moment, and then it gives way.
      if (!s.right && started > due + 0.55) {
        if (e.broken === 0) e.speed += 30 * (k % 2 ? 1 : -1);
        e.broken = o.still ? 1 : damp(e.broken, 1, 7, dt);
        if (e.broken > 0.997) e.broken = 1;
      }
      // A string swings back fast, a loose end slowly.
      const stiff = e.broken > 0.5 ? 26 : 1500;
      const loss = e.broken > 0.5 ? 1.5 : 3.4;
      for (let q = 0; q < 4; q++) {
        e.speed += (-stiff * e.swing - loss * 2 * e.speed) * (dt / 4);
        e.swing += e.speed * (dt / 4);
      }
      if (Math.abs(e.swing) < 0.004 && Math.abs(e.speed) < 0.1) e.swing = e.speed = 0;
      const on = k === chosen ? 1 : 0;
      e.on = o.still ? on : damp(e.on, on, 12, dt);
      if (Math.abs(e.on - on) < 0.01) e.on = on;
      busy ||= e.swing !== 0 || e.on !== on || (e.tight > 0 && e.tight < 1) || (e.broken > 0 && e.broken < 1);
      for (let q = from[k]!; q < from[k]! + each; q++) {
        own.setXYZW(q, e.x, e.top, e.bottom, e.broken);
        move.setXYZW(q, Math.max(-1.6, Math.min(1.6, e.swing)), e.tight, e.on, (k * 0.37) % 6);
      }
    });
    own.needsUpdate = move.needsUpdate = true;
    if (ready) world.renderer.render(scene, camera);
    return !o.still && busy;
  };
  world.renderer.setClearColor(new THREE.Color(...rgb(colours.sky)));
  await world.open(scene, camera);
  return {
    place(at) {
      at.forEach((p, i) => Object.assign(state[i]!, { x: p.x, top: -p.top, bottom: -p.bottom }));
      const rows = new Map<number, typeof state>();
      for (const e of state) rows.set(Math.round(e.top), [...(rows.get(Math.round(e.top)) ?? []), e]);
      const ends = [...rows.values()].flatMap((row) => [0, 1].map((low) => ({ a: row[0]!, z: row.at(-1)!, low })));
      bars.forEach((bar, i) => {
        const end = ends[i];
        bar.visible = !!end;
        if (!end) return;
        bar.position.set((end.a.x + end.z.x) / 2, end.low ? end.a.bottom : end.a.top, end.low ? 130 : -130);
        bar.scale.x = end.z.x - end.a.x + 34;
      });
      ready = true;
      frame(0);
      world.wake();
    },
    pluck(i, force = 1) {
      const e = state[i];
      if (!e || o.still || e.tight < 1) return;
      e.speed += (e.broken > 0.5 ? 5 : 44) * force;
      world.wake();
    },
    choose(i) {
      chosen = i;
      world.wake();
      if (o.still && ready) frame(0);
    },
    play() {
      if (started >= 0) return;
      started = 0;
      world.wake();
    },
    dispose: () => world.dispose(),
  };
}
