import * as THREE from "three";

/** Round lights with a soft halo. Close up they show a lit side, so they read as bodies and not as dots. */
export function stars(count: number) {
  const geometry = new THREE.BufferGeometry();
  const place = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  const tint = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  // size, brightness, mark
  const look = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  geometry.setAttribute("position", place);
  geometry.setAttribute("tint", tint);
  geometry.setAttribute("look", look);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    uniforms: { scale: { value: 1 }, ratio: { value: 1 }, show: { value: 1 }, time: { value: 0 }, gather: { value: 1 }, wide: { value: 1 }, glow: { value: 1 } },
    vertexShader: `attribute vec3 tint, look; uniform float scale, ratio, time, gather, wide; varying vec3 hue; varying vec3 k;
      // Where a body comes from before everything is sorted: any place in a ball, but the same one each time.
      vec3 loose(vec3 v) { vec3 h = fract(sin(vec3(dot(v, vec3(12.98, 78.23, 37.72)), dot(v, vec3(39.35, 11.13, 83.16)), dot(v, vec3(73.16, 52.24, 9.15)))) * 4375.85); float a = h.x * 6.2832, u = h.y * 2. - 1.; return vec3(cos(a) * sqrt(1. - u * u), u * .7, sin(a) * sqrt(1. - u * u)) * wide * (.35 + h.z); }
      void main() {
        vec3 here = position;
        if (gather < 1.) { float late = fract(sin(dot(position.xz, vec2(4.1, 9.7))) * 91.7) * .35, g = clamp((gather - late) / .65, 0., 1.); g = 1. - pow(1. - g, 3.); float turn = (1. - g) * 2.4; here = mix(loose(position), position, g); here.xz = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * here.xz; }
        vec4 p = modelViewMatrix * vec4(here, 1.); float r = max(look.x * scale / max(.001, -p.z), .85 * ratio);
        r *= 1. + look.z * .35; hue = tint; k = vec3(r, look.y, look.z);
        gl_PointSize = min(r * 2. * (3. + look.z * 1.5), 900.); gl_Position = projectionMatrix * p; if (-p.z < .02) gl_Position = vec4(2., 2., 2., 1.);
      }`,
    fragmentShader: `uniform float show, ratio, glow; varying vec3 hue; varying vec3 k;
      void main() {
        float wide = 3. + k.z * 1.5; vec2 q = (gl_PointCoord - .5) * 2. * wide; float d = length(q), soft = 1.2 / max(k.x, 1.);
        float core = smoothstep(1. + soft, 1. - soft, d), halo = pow(max(0., 1. - d / wide), 2.6) * .42 * glow;
        float ring = k.z * smoothstep(soft * 1.6, 0., abs(d - 2.1));
        vec3 n = vec3(q.x, -q.y, sqrt(max(0., 1. - d * d))); float lit = mix(1., .42 + .75 * max(0., dot(n, normalize(vec3(-.5, .6, .62)))), smoothstep(4. * ratio, 16. * ratio, k.x));
        vec3 c = mix(hue, vec3(1.), core * .18) * mix(1., lit, core);
        float a = max(core, max(halo, ring)) * k.y * show; if (a < .004) discard; gl_FragColor = vec4(mix(c, vec3(1., .8, .45), ring * (1. - core)), a);
      }`,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  return { points, place, tint, look, material, dispose: () => (geometry.dispose(), material.dispose()) };
}
