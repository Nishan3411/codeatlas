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
    uniforms: { scale: { value: 1 }, ratio: { value: 1 }, show: { value: 1 }, time: { value: 0 } },
    vertexShader: `attribute vec3 tint, look; uniform float scale, ratio, time; varying vec3 hue; varying vec3 k;
      void main() {
        vec4 p = modelViewMatrix * vec4(position, 1.); float r = max(look.x * scale / max(.001, -p.z), .85 * ratio);
        r *= 1. + look.z * .35; hue = tint; k = vec3(r, look.y, look.z);
        gl_PointSize = min(r * 2. * (3. + look.z * 1.5), 900.); gl_Position = projectionMatrix * p; if (-p.z < .02) gl_Position = vec4(2., 2., 2., 1.);
      }`,
    fragmentShader: `uniform float show, ratio; varying vec3 hue; varying vec3 k;
      void main() {
        float wide = 3. + k.z * 1.5; vec2 q = (gl_PointCoord - .5) * 2. * wide; float d = length(q), soft = 1.2 / max(k.x, 1.);
        float core = smoothstep(1. + soft, 1. - soft, d), halo = pow(max(0., 1. - d / wide), 2.6) * .42;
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
