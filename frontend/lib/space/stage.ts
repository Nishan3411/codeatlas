import * as THREE from "three";

export const ease = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;
export const rgb = (text: string): [number, number, number] => {
  if (text[0] === "#") return [1, 3, 5].map((i) => parseInt(text.slice(i, i + 2), 16) / 255) as [number, number, number];
  const m = text.match(/[\d.]+/g)!.map(Number);
  return [m[0]! / 255, m[1]! / 255, m[2]! / 255];
};

interface Options {
  /** Draws one picture. Returns true while something still moves. */
  frame(dt: number, clock: number): boolean;
  size?(w: number, h: number): void;
  onLost?(): void;
}

/**
 * What every 3D picture needs: a renderer whose colours are taken as they are, the right size, and no work while it is
 * out of sight or at rest.
 */
export function stage(canvas: HTMLCanvasElement, o: Options) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.debug.checkShaderErrors = process.env.NODE_ENV !== "production";
  const junk: { dispose(): void }[] = [renderer];
  let [ready, seen, dead, frame, before, clock, ratio, slow, count, awake] = [false, false, false, 0, 0, 0, Math.min(devicePixelRatio, 2), 0, 0, true];
  let [w, h] = [1, 1];
  const draw = (dt: number) => {
    clock += dt;
    return o.frame(dt, clock);
  };
  const tick = (now: number) => {
    frame = 0;
    const real = (now - before) / 1000 || 0.016;
    before = now;
    if (real < 0.2 && real > 0.024) slow++;
    if (++count >= 90) {
      if (slow > 40 && ratio > 1) {
        ratio = Math.max(1, ratio - 0.35);
        fit();
      }
      slow = count = 0;
    }
    awake = draw(Math.min(0.05, real));
    if (awake) go();
  };
  const go = () => {
    if (frame || dead || !ready || !seen || document.hidden) return;
    if (!awake) before = performance.now() - 16;
    awake = true;
    frame = requestAnimationFrame(tick);
  };
  const fit = () => {
    const box = canvas.getBoundingClientRect();
    if (!box.width) return;
    [w, h] = [Math.max(1, canvas.clientWidth), Math.max(1, canvas.clientHeight)];
    renderer.setPixelRatio(Math.min(devicePixelRatio, ratio));
    renderer.setSize(w, h, false);
    o.size?.(w, h);
    if (ready) draw(0);
  };
  const size = new ResizeObserver(fit);
  const sight = new IntersectionObserver(([e]) => {
    seen = !!e?.isIntersecting;
    if (seen) {
      before = performance.now() - 16;
      go();
    } else {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  }, { rootMargin: "60px" });
  const lost = (e: Event) => {
    e.preventDefault();
    o.onLost?.();
  };
  const back = () => go();
  canvas.addEventListener("webglcontextlost", lost);
  document.addEventListener("visibilitychange", back);
  return {
    renderer,
    keep: <T extends { dispose(): void }>(x: T): T => (junk.push(x), x),
    wake: go,
    /** Call once when the scene is built. Shaders are prepared without holding up the page. */
    async open(scene: THREE.Scene, camera: THREE.Camera) {
      await renderer.compileAsync(scene, camera);
      if (dead) return;
      ready = true;
      fit();
      size.observe(canvas);
      sight.observe(canvas);
    },
    dispose() {
      dead = true;
      cancelAnimationFrame(frame);
      size.disconnect();
      sight.disconnect();
      document.removeEventListener("visibilitychange", back);
      canvas.removeEventListener("webglcontextlost", lost);
      for (const x of junk) x.dispose();
    },
  };
}
