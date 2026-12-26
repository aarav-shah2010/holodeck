import type { Vec3 } from '../geometry/math.ts';
import { lightMatrix, type Mat4 } from '../core/mat4.ts';
import { project, safeEye, throughGlass, windowProjection } from '../core/projection.ts';
import type { World } from '../scene/types.ts';
import { Renderer, type Extra } from '../render/renderer.ts';

/** Joins a world, an eye and the renderer. Knows nothing about cameras, voice or buttons. */
export class Stage {
  r: Renderer; world: World; eye: Vec3 = [0, 30, 600]; size = { w: 326, h: 200 }; vp: Mat4 = new Float32Array(16);
  private extra: Extra | undefined; private bound: World | null = null; private t = 0;
  constructor(r: Renderer, w: World) { this.r = r; this.world = w; }

  /** `mm` is the physical size of the window opening. */
  resize(mm: { w: number; h: number }) { if (Math.abs(mm.w - this.size.w) + Math.abs(mm.h - this.size.h) < 0.01 && this.bound === this.world) return; this.size = mm; this.world.resize(mm); }
  show(w: World) { this.world = w; w.resize(this.size); }

  frame(dt: number) {
    const w = this.world, d = Math.min(dt, 0.1);
    if (this.bound !== w) { this.bound = w; this.extra = w.attach?.(this.r); }
    this.t += d; w.update(d, this.t);
    this.eye = safeEye(this.eye);
    this.vp = windowProjection(this.eye, this.size.w, this.size.h, Math.max(10, this.eye[2] - 330), this.eye[2] - w.box.lo[2] + 400);
    const c: Vec3 = [0, 1, 2].map((k) => (w.box.lo[k] + w.box.hi[k]) / 2) as Vec3, radius = Math.hypot(...[0, 1, 2].map((k) => w.box.hi[k] - w.box.lo[k])) / 2 + 12, s = w.light.sun;
    this.r.frame(w.items, {
      vp: this.vp, light: lightMatrix(c, radius, [-s[0], -s[1], -s[2]]), lightRadius: radius, eye: this.eye, time: this.t, width: this.size.w, height: this.size.h,
      sun: s, sunColor: w.light.sunColor, soft: w.light.soft, exposure: w.light.exposure, lo: w.box.lo, hi: w.box.hi, walls: w.box.walls, beyond: w.light.beyond ?? [0.5, 0.48, 0.45], panels: w.light.panels, lamps: w.light.lamps, clip: w.clip, accent: w.accent,
    }, this.extra);
  }
  /** Position on the glass, as a fraction of the window from its top left, of a point in the world. */
  onGlass(p: Vec3): { x: number; y: number; front: boolean } {
    if (p[2] >= this.eye[2] - 1) return { x: 0, y: 0, front: false };
    const [x, y] = throughGlass(this.eye, p); return { x: x / this.size.w + 0.5, y: 0.5 - y / this.size.h, front: true };
  }
  fromGlass(x: number, y: number): Vec3 { return [(x - 0.5) * this.size.w, (0.5 - y) * this.size.h, 0]; }
  ndc(p: Vec3) { return project(this.vp, p); }
}
