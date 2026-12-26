import type { Vec3 } from '../geometry/math.ts';
import type { Plan } from '../geometry/types.ts';

/** Where each part goes when the assembly is pulled apart, and when it starts to move. */
export interface Explosion {
  to: Vec3[]; start: number[];
  /** How the layout was found, shown to the viewer. */
  basis: 'collision-free' | 'planned' | 'radial';
  order: number[][];
}
export interface Extent { min: Vec3; max: Vec3 }

/**
 * Lays removed parts out along their exit directions, in removal order.
 *
 * Every step of the plan was verified: part i can leave along d while everything removed after it is still in place.
 * If all parts share one axis and an earlier part always stays at least as far out as a later one, then relative to
 * the later part the earlier one only ever moves along its verified path. So the whole explosion is collision-free at
 * every moment, although all parts move at once.
 */
export function fromPlan(ext: Extent[], plan: Plan, gap: number): Explosion {
  const n = ext.length, to: Vec3[] = Array.from({ length: n }, () => [0, 0, 0]), start = new Array(n).fill(0), order = plan.steps.map((s) => s.moves.map((m) => m.part));
  const lanes: { d: Vec3; end: number; reach: number }[] = [], S = plan.steps;
  const gone = new Set(order.flat()), left = ext.map((_, i) => i).filter((i) => !gone.has(i)), core = left.length ? left : order[order.length - 1] ?? [];
  const span = (ids: number[], d: Vec3) => { let a = Infinity, b = -Infinity; for (const i of ids) for (let k = 0; k < 8; k++) { const e = ext[i], v = d[0] * (k & 1 ? e.max[0] : e.min[0]) + d[1] * (k & 2 ? e.max[1] : e.min[1]) + d[2] * (k & 4 ? e.max[2] : e.min[2]); a = Math.min(a, v); b = Math.max(b, v); } return [a, b]; };
  for (let s = S.length - (left.length ? 1 : 2); s >= 0; s--) {
    // Like parts come out in one step, but not always the same way.
    const ways: { d: Vec3; ids: number[] }[] = [];
    for (const m of S[s].moves) { const l = m.path[m.path.length - 1], L = Math.hypot(...l) || 1, d: Vec3 = [l[0] / L, l[1] / L, l[2] / L], w = ways.find((q) => q.d[0] * d[0] + q.d[1] * d[1] + q.d[2] * d[2] > 0.999); if (w) w.ids.push(m.part); else ways.push({ d, ids: [m.part] }); }
    for (const { d, ids } of ways) {
      let lane = lanes.find((q) => q.d[0] * d[0] + q.d[1] * d[1] + q.d[2] * d[2] > 0.999);
      if (!lane) lanes.push(lane = { d, end: span(core, d)[1], reach: 0 });
      const [a, b] = span(ids, d), off = Math.max(lane.reach, lane.end + gap - a);
      lane.reach = off; lane.end = b + off;
      for (const i of ids) { to[i] = [d[0] * off, d[1] * off, d[2] * off]; start[i] = s / S.length; }
    }
  }
  const one = lanes.every((q) => Math.abs(q.d[0] * lanes[0].d[0] + q.d[1] * lanes[0].d[1] + q.d[2] * lanes[0].d[2]) > 0.999), straight = S.every((s) => s.moves.every((m) => m.path.length === 1));
  return { to, start, basis: one && straight ? 'collision-free' : 'planned', order };
}

export function radial(ext: Extent[]): Explosion {
  const c = ext.map((e): Vec3 => [(e.min[0] + e.max[0]) / 2, (e.min[1] + e.max[1]) / 2, (e.min[2] + e.max[2]) / 2]);
  const m = c.reduce((s, p) => [s[0] + p[0] / c.length, s[1] + p[1] / c.length, s[2] + p[2] / c.length] as Vec3, [0, 0, 0] as Vec3);
  return { to: c.map((p) => [(p[0] - m[0]) * 1.4, (p[1] - m[1]) * 1.4, (p[2] - m[2]) * 1.4]), start: ext.map(() => 0), basis: 'radial', order: [] };
}

/** Displacement factor of a part at an overall amount from 0 to 1. Earlier removals lead and never fall behind. */
export function progress(amount: number, start: number): number {
  const u = Math.min(1, Math.max(0, (amount * 1.6 - start * 0.6)));
  return u * u * (3 - 2 * u);
}
