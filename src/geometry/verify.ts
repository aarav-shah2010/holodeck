import { add, cross, len, norm, scale, sub, type Vec3 } from './math.ts';
import type { Mesh, Part, Plan } from './types.ts';

/**
 * Second opinion on a plan. It shares no code with the span rasteriser: sample points on each
 * moving part are traced along the path as segments and tested against the triangles of every
 * part still in place, and the other way round.
 */
export interface Collision { step: number; part: number; hits: number; samples: number; with: number }

interface Shape { min: Vec3; max: Vec3; pts: { p: Vec3 }[]; tri: Float64Array }

function sample(mesh: Mesh, inset: number, budget: number): Shape {
  const { positions: P, indices: ix } = mesh, pts: { p: Vec3 }[] = [];
  const v = (i: number): Vec3 => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
  const tri = new Float64Array(ix.length * 3);
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  let area = 0;
  const areas: number[] = [];
  for (let t = 0; t < ix.length; t += 3) {
    const A = v(ix[t]), B = v(ix[t + 1]), C = v(ix[t + 2]);
    tri.set([...A, ...B, ...C], t * 3);
    for (const q of [A, B, C]) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], q[k]); max[k] = Math.max(max[k], q[k]); }
    const a = len(cross(sub(B, A), sub(C, A))) / 2;
    areas.push(a); area += a;
  }
  // Low-discrepancy points spread by area, pushed just under the surface so resting contact is not a hit.
  let carry = 0.5, k = 1;
  for (let t = 0; t < areas.length; t++) {
    carry += (areas[t] / area) * budget;
    for (; carry >= 1; carry--, k++) {
      let r = (k * 0.7548776662466927) % 1, s = (k * 0.5698402909980532) % 1;
      if (r + s > 1) { r = 1 - r; s = 1 - s; }
      const A = v(ix[t * 3]), B = v(ix[t * 3 + 1]), C = v(ix[t * 3 + 2]);
      const e1 = sub(B, A), e2 = sub(C, A), n = norm(cross(e1, e2));
      pts.push({ p: add(add(A, add(scale(e1, r), scale(e2, s))), scale(n, -inset)) });
    }
  }
  return { min, max, pts, tri };
}

/** Does segment o -> o + d cross the shape? Points that start inside (threads, press fits) are ignored. */
function crosses(S: Shape, o: Vec3, d: Vec3): boolean {
  for (let k = 0; k < 3; k++) if (Math.max(o[k], o[k] + d[k]) < S.min[k] || Math.min(o[k], o[k] + d[k]) > S.max[k]) return false;
  const T = S.tri;
  let near = Infinity, entering = false;
  for (let t = 0; t < T.length; t += 9) {
    const e1x = T[t + 3] - T[t], e1y = T[t + 4] - T[t + 1], e1z = T[t + 5] - T[t + 2];
    const e2x = T[t + 6] - T[t], e2y = T[t + 7] - T[t + 1], e2z = T[t + 8] - T[t + 2];
    const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-12) continue;
    const sx = o[0] - T[t], sy = o[1] - T[t + 1], sz = o[2] - T[t + 2];
    const u = (sx * px + sy * py + sz * pz) / det;
    if (u < 0 || u > 1) continue;
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
    const w = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
    if (w < 0 || u + w > 1) continue;
    const f = (e2x * qx + e2y * qy + e2z * qz) / det;
    if (f > 1e-9 && f <= 1 && f < near) { near = f; entering = det > 0; }
  }
  return near < Infinity && entering;
}

export function verifyPlan(parts: Part[], plan: Plan, tolerance: number, samples = 240): Collision[] {
  const shapes = parts.map((p) => sample(p.mesh, tolerance * 1.5, samples));
  const place = new Int32Array(parts.length);
  const out: Collision[] = [];
  let next = 1;
  plan.steps.forEach((s, si) => {
    const moving = new Set(s.moves.map((m) => m.part)), where = place[s.moves[0].part];
    const bundle = s.kind === 'bundle';
    s.moves.forEach((m, mi) => {
      const later = new Set(bundle ? moving : s.moves.slice(0, mi + 1).map((x) => x.part));
      for (let b = 0; b < parts.length; b++) {
        if (later.has(b) || place[b] !== where) continue;
        let hits = 0, n = 0, at: Vec3 = [0, 0, 0];
        for (const seg of m.path) {
          const A = shapes[m.part], B = shapes[b];
          // Skip pairs whose swept boxes never meet.
          if ([0, 1, 2].some((k) => A.max[k] + at[k] + Math.max(0, seg[k]) < B.min[k] || A.min[k] + at[k] + Math.min(0, seg[k]) > B.max[k])) { n += A.pts.length + B.pts.length; at = add(at, seg); continue; }
          const back = scale(seg, -1);
          for (const q of shapes[m.part].pts) { n++; if (crosses(shapes[b], add(q.p, at), seg)) hits++; }
          for (const q of shapes[b].pts) { n++; if (crosses(shapes[m.part], sub(q.p, at), back)) hits++; }
          at = add(at, seg);
        }
        if (hits) out.push({ step: si, part: m.part, hits, samples: n, with: b });
      }
    });
    for (const p of moving) place[p] = bundle ? next : -1 - next;
    next++;
  });
  return out;
}

/** Collisions that matter: more than stray samples, and not already declared by a forced step. */
export function realCollisions(plan: Plan, list: Collision[]): Collision[] {
  return list.filter((c) => plan.steps[c.step].kind !== 'forced' && c.hits / c.samples > 0.004);
}
