import type { Mesh, Material } from '../geometry/types.ts';
import { box, join, map, type P2 } from '../geometry/cad.ts';
import type { Vec3 } from '../geometry/math.ts';
import { identity, qSlerp, type Quat } from '../core/mat4.ts';
import type { Item, Param } from './types.ts';
import type { PanelLight } from '../render/renderer.ts';

export const hex = (h: string): Vec3 => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as Vec3;
export const mat = (h: string, roughness: number, pattern = 0, metallic = 0, extra: Partial<Material> = {}): Material => ({ color: hex(h), roughness, metallic, pattern, ...extra });
/** sRGB to linear, for wall reflectance and highlight colours. */
export const linear = (c: Vec3): Vec3 => c.map((v) => v ** 2.2) as Vec3;

/** Eases x towards y with a time constant in seconds, the same at any frame rate. */
export const ease = (x: number, y: number, tau: number, dt: number) => (Math.abs(y - x) < 1e-5 ? y : y + (x - y) * Math.exp(-dt / tau));
export const ease3 = (x: Vec3, y: Vec3, tau: number, dt: number): Vec3 => [ease(x[0], y[0], tau, dt), ease(x[1], y[1], tau, dt), ease(x[2], y[2], tau, dt)];
export const easeQ = (x: Quat, y: Quat, tau: number, dt: number) => qSlerp(x, y, 1 - Math.exp(-dt / tau));
export const smooth = (t: number) => { const u = Math.min(1, Math.max(0, t)); return u * u * (3 - 2 * u); };

export function boundsOf(m: Mesh): { min: Vec3; max: Vec3; c: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity], p = m.positions;
  for (let i = 0; i < p.length; i++) { const k = i % 3; if (p[i] < min[k]) min[k] = p[i]; if (p[i] > max[k]) max[k] = p[i]; }
  return { min, max, c: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2] };
}

/** A box with rounded edges, with even fillets however long the sides are. */
export function softBox(w: number, h: number, d: number, r: number, at: Vec3 = [0, 0, 0], puff = 0, n = 4): Mesh {
  r = Math.min(r, w / 2, h / 2, d / 2);
  const pos: number[] = [], idx: number[] = [], half: Vec3 = [w / 2, h / 2, d / 2], ts: number[] = [];
  for (let i = 0; i <= n; i++) ts.push(-1 + (i / n)); // fillet
  const mid = puff ? 6 : 1, N = 2 * n + mid;
  const co = (i: number, H: number): { a: number; s: number } => (i <= n ? { a: (i / n - 1) * Math.PI / 4, s: -(H - r) } : i >= n + mid ? { a: ((i - n - mid) / n) * Math.PI / 4, s: H - r } : { a: 0, s: -(H - r) + 2 * (H - r) * (i - n) / mid });
  for (let f = 0; f < 6; f++) {
    const ax = f >> 1, sg = f & 1 ? 1 : -1, u = (ax + 1) % 3, v = (ax + 2) % 3, base = pos.length / 3;
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
      const A = co(i, half[u]), B = co(j, half[v]), x = Math.tan(A.a), y = Math.tan(B.a), l = Math.hypot(1, x, y), q: Vec3 = [0, 0, 0];
      q[ax] = sg * (half[ax] - r + r / l); q[u] = A.s + r * x / l; q[v] = B.s + r * y / l;
      if (puff) { const e = (1 - (q[u] / half[u]) ** 2) * (1 - (q[v] / half[v]) ** 2); q[ax] += sg * puff * e; }
      pos.push(q[0] + at[0], q[1] + at[1], q[2] + at[2]);
    }
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = base + j * (N + 1) + i, b = a + 1, c = a + N + 1, e = c + 1; if (sg > 0) idx.push(a, b, e, a, e, c); else idx.push(a, e, b, a, c, e); }
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}
/** CAD shapes are built z-up. Worlds are y-up. */
export const upright = (m: Mesh): Mesh => map(m, (x, y, z) => [x, z, -y]);
export const shift = (m: Mesh, x: number, y: number, z: number): Mesh => map(m, (a, b, c) => [a + x, b + y, c + z]);
export const circleY = (r: number, n = 32): P2[] => Array.from({ length: n }, (_, i) => [r * Math.cos(i / n * 2 * Math.PI), r * Math.sin(i / n * 2 * Math.PI)]);

export const fixed = (id: number, name: string, mesh: Mesh, material: Material, extra: Partial<Item> = {}): Item => ({ id, name, mesh, material, m: identity(), pick: false, ...extra });

/** The inside of the box behind the glass. Its front edges meet the edges of the window exactly. */
export function shell(lo: Vec3, hi: Vec3, m: { floor: Material; back: Material; side: Material; top: Material }, id = -100): Item[] {
  const t = 8, [a, b, c] = lo, [d, e, f] = hi, front = f + 0.01;
  return [
    fixed(id, 'Floor', box(a - t, d + t, b - t, b, c - t, front), m.floor),
    fixed(id - 1, 'Back wall', box(a - t, d + t, b, e, c - t, c), m.back, { shadow: false }),
    fixed(id - 2, 'Left wall', box(a - t, a, b, e, c, front), m.side, { shadow: false }),
    fixed(id - 3, 'Right wall', box(d, d + t, b, e, c, front), m.side, { shadow: false }),
    fixed(id - 4, 'Ceiling', box(a - t, d + t, e, e + t, c - t, front), m.top, { shadow: false }),
  ];
}
export const settle = (ps: Param[], goal: Map<string, number>, dt: number) => { for (const p of ps) { const g = goal.get(p.key); if (g !== undefined) p.value = p.smooth ? ease(p.value, g, p.smooth, dt) : g; } };
export { join, box };

/** Soft light from the viewer's side of the glass. Without it, polished faces turned to the viewer would mirror darkness. */
export const beyond = (s: { w: number; h: number }, k = 1): PanelLight => ({ centre: [s.w * 0.12, s.h * 0.75, 330], u: [-s.w * 0.7, 0, 0], v: [0, s.h * 0.45, 0], color: [1.25 * k, 1.22 * k, 1.16 * k] });
