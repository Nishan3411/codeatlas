import * as THREE from "three";

export interface Arc {
  from: THREE.Vector3;
  to: THREE.Vector3;
  /** 0 solid, 1 dashed, 2 dotted */
  style: number;
  colour: [number, number, number];
  bow: number;
}

/** Curved lines with a width in pixels. They grow from one end to the other, and carry a slow pulse in that direction. */
export function arcs(list: Arc[], steps: number, width: number) {
  const n = list.length * (steps + 1) * 2;
  const data = { a: new Float32Array(n * 3), b: new Float32Array(n * 3), c: new Float32Array(n * 3), tint: new Float32Array(n * 3), at: new Float32Array(n * 4) };
  const index: number[] = [];
  const middle = new THREE.Vector3();
  let v = 0;
  list.forEach((arc, i) => {
    const long = arc.from.distanceTo(arc.to);
    middle.addVectors(arc.from, arc.to).multiplyScalar(0.5).y += long * arc.bow;
    for (let k = 0; k <= steps; k++)
      for (const side of [-1, 1]) {
        arc.from.toArray(data.a, v * 3);
        arc.to.toArray(data.b, v * 3);
        middle.toArray(data.c, v * 3);
        data.tint.set(arc.colour, v * 3);
        data.at.set([k / steps, side, arc.style, i / Math.max(1, list.length)], v * 4);
        if (k < steps && side < 0) index.push(v, v + 1, v + 2, v + 2, v + 1, v + 3);
        v++;
      }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(data.a, 3));
  geometry.setAttribute("b", new THREE.BufferAttribute(data.b, 3));
  geometry.setAttribute("c", new THREE.BufferAttribute(data.c, 3));
  geometry.setAttribute("tint", new THREE.BufferAttribute(data.tint, 3));
  geometry.setAttribute("at", new THREE.BufferAttribute(data.at, 4));
  geometry.setIndex(index);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    side: THREE.DoubleSide,
    uniforms: { size: { value: new THREE.Vector2(1, 1) }, width: { value: width }, grow: { value: 0 }, show: { value: 1 }, time: { value: 0 } },
    vertexShader: `attribute vec3 b, c, tint; attribute vec4 at; uniform vec2 size; uniform float width, grow; varying vec3 hue; varying vec3 k; varying float px;
      vec3 on(float t) { return mix(mix(position, c, t), mix(c, b, t), t); }
      vec4 clip(float t) { return projectionMatrix * modelViewMatrix * vec4(on(t), 1.); }
      void main() {
        float reach = clamp(grow * 1.5 - at.w * .5, 0., 1.), t = at.x * reach;
        vec4 p = clip(t), q = clip(min(1., t + .01)), o = clip(max(0., t - .01));
        vec2 d = (q.xy / max(q.w, .001) - o.xy / max(o.w, .001)) * size; d = length(d) > .0001 ? normalize(d) : vec2(1., 0.);
        p.xy += vec2(-d.y, d.x) * at.y * width / size * p.w;
        vec4 s = clip(0.), e = clip(1.); px = t * length((e.xy / max(e.w, .001) - s.xy / max(s.w, .001)) * size) * .5;
        hue = tint; k = vec3(t, at.z, at.w); gl_Position = p;
      }`,
    fragmentShader: `uniform float show, time; varying vec3 hue; varying vec3 k; varying float px;
      void main() {
        if (k.y > 1.5) { if (fract(px / 7.) > .35) discard; } else if (k.y > .5) { if (fract(px / 13.) > .62) discard; }
        float pulse = smoothstep(.12, 0., abs(fract(time * .22 + k.z * 3.7) * 1.3 - .15 - k.x));
        gl_FragColor = vec4(mix(hue, vec3(1.), pulse * .55), show * (.62 + .38 * pulse));
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return { mesh, material, dispose: () => (geometry.dispose(), material.dispose()) };
}
