import type { Mesh } from '../geometry/types.ts';
import { norm, sub, type Vec3 } from '../geometry/math.ts';
import { boundsOf } from '../scene/kit.ts';
import { apply } from '../core/mat4.ts';
import type { Item, World } from '../scene/types.ts';

const spheres = new WeakMap<Mesh, { c: Vec3; r: number }>();
export function sphereOf(m: Mesh) { let s = spheres.get(m); if (!s) { const b = boundsOf(m); s = { c: b.c, r: Math.hypot(...sub(b.max, b.min)) / 2 }; spheres.set(m, s); } return s; }
export const centreOf = (i: Item): Vec3 => apply(i.m, sphereOf(i.mesh).c);
const scaleOf = (m: Float32Array) => Math.hypot(m[0], m[1], m[2]);

/** First thing met along a ray, with the point where it was met. Parts that are cut away or hidden do not count. */
export function pick(w: World, from: Vec3, through: Vec3): { id: number; at: Vec3 } | null {
  const d = norm(sub(through, from)); let best = Infinity, id = -1;
  for (const it of w.items) {
    if (it.hidden || (!it.pick && it.id > -100) || (it.solid ?? 1) < 0.6 || it.shadow === false && !it.pick) continue;
    const s = sphereOf(it.mesh), c = apply(it.m, s.c), k = scaleOf(it.m), v = sub(c, from), t = v[0] * d[0] + v[1] * d[1] + v[2] * d[2], r = s.r * k, off = v[0] * v[0] + v[1] * v[1] + v[2] * v[2] - t * t;
    if (off > r * r || t + r < 0 || t - r > best) continue;
    // The ray in the part's own space. Its length there differs by the scale, which cancels in t.
    const m = it.m, kk = k * k, inv = (x: number, y: number, z: number): Vec3 => [(m[0] * x + m[1] * y + m[2] * z) / kk, (m[4] * x + m[5] * y + m[6] * z) / kk, (m[8] * x + m[9] * y + m[10] * z) / kk];
    const o = inv(from[0] - m[12], from[1] - m[13], from[2] - m[14]), e = inv(d[0], d[1], d[2]), p = it.mesh.positions, ix = it.mesh.indices;
    for (let i = 0; i < ix.length; i += 3) {
      const a = ix[i] * 3, b = ix[i + 1] * 3, q = ix[i + 2] * 3, ax = p[a], ay = p[a + 1], az = p[a + 2];
      const ux = p[b] - ax, uy = p[b + 1] - ay, uz = p[b + 2] - az, vx = p[q] - ax, vy = p[q + 1] - ay, vz = p[q + 2] - az;
      const hx = e[1] * vz - e[2] * vy, hy = e[2] * vx - e[0] * vz, hz = e[0] * vy - e[1] * vx, det = ux * hx + uy * hy + uz * hz; if (Math.abs(det) < 1e-12) continue;
      const sx = o[0] - ax, sy = o[1] - ay, sz = o[2] - az, u = (sx * hx + sy * hy + sz * hz) / det; if (u < 0 || u > 1) continue;
      const gx = sy * uz - sz * uy, gy = sz * ux - sx * uz, gz = sx * uy - sy * ux, w2 = (e[0] * gx + e[1] * gy + e[2] * gz) / det; if (w2 < 0 || u + w2 > 1) continue;
      const tt = (vx * gx + vy * gy + vz * gz) / det; if (tt <= 1 || tt >= best) continue;
      if (it.cut) { const c0 = w.clip; if ((from[0] + d[0] * tt) * c0[0] + (from[1] + d[1] * tt) * c0[1] + (from[2] + d[2] * tt) * c0[2] > c0[3]) continue; }
      best = tt; id = it.pick ? it.id : -1000;
    }
  }
  return id >= 0 ? { id, at: [from[0] + d[0] * best, from[1] + d[1] * best, from[2] + d[2] * best] } : null;
}
