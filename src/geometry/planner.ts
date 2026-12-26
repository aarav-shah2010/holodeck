import { bitClear, bitGet, bitList, bitSet, bitsOf, dot, scale, add, type Vec3 } from './math.ts';
import {
  blockersOf, dirOf, exitDistance, holdArea, testPair, travel, viewAlong,
  type AxisView, type BlockingTable, type Tolerance,
} from './blocking.ts';
import type { Part, PartInfo, Plan, Step } from './types.ts';

export interface PlanContext {
  parts: Part[]; info: PartInfo[]; T: BlockingTable; tol: Tolerance;
  /** The part everything else is mounted to. It stays put unless it is the target. */
  base: number;
  size: number;
  view(k: number): AxisView;
  /** Parallel to T directions: which directions a turned fastener may leave along. */
  axial: (number[] | null)[];
}

export function planContext(parts: Part[], info: PartInfo[], T: BlockingTable, tol: Tolerance): PlanContext {
  const lo = [0, 1, 2].map((k) => Math.min(...info.map((p) => p.min[k])));
  const hi = [0, 1, 2].map((k) => Math.max(...info.map((p) => p.max[k])));
  const boxVol = (p: PartInfo) => (p.max[0] - p.min[0]) * (p.max[1] - p.min[1]) * (p.max[2] - p.min[2]);
  let base = 0;
  info.forEach((p, i) => { if (boxVol(p) * Math.sqrt(p.volume) > boxVol(info[base]) * Math.sqrt(info[base].volume)) base = i; });
  const cache = new Map<number, AxisView>();
  const axial = info.map((p) => {
    if (!p.axis || (p.kind !== 'screw' && p.kind !== 'pin' && p.kind !== 'nut')) return null;
    const ds: number[] = [];
    for (let d = 0; d < T.axes.length * 2; d++) {
      const c = dot(dirOf(T, d), p.axis);
      if (c > 0.999 || (p.kind !== 'screw' && c < -0.999)) ds.push(d);
    }
    return ds.length ? ds : null;
  });
  return {
    parts, info, T, tol, base, axial, size: Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]),
    view(k) {
      let v = cache.get(k);
      if (!v) { if (cache.size > 6) cache.delete(cache.keys().next().value!); v = viewAlong(parts, T.axes[k]); }
      else cache.delete(k);
      cache.set(k, v);
      return v;
    },
  };
}

const isFastener = (p: PartInfo) => p.kind === 'screw' || p.kind === 'nut';
const toolFor = (p: PartInfo): Step['tool'] => (isFastener(p) ? 'driver' : p.kind === 'clip' ? 'pliers' : 'hand');

export const allParts = (C: PlanContext, absent: number[] = []) => {
  const s = bitsOf(C.T.n, C.parts.keys());
  for (const a of absent) bitClear(s, a);
  return s;
};

function isFree(C: PlanContext, dir: number, p: number, present: Uint32Array): boolean {
  const row = blockersOf(C.T, dir, p);
  for (let w = 0; w < C.T.words; w++) if (row[w] & present[w]) return false;
  return true;
}

export function freeDirections(C: PlanContext, p: number, present: Uint32Array): number[] {
  const out: number[] = [];
  for (let d = 0; d < C.T.axes.length * 2; d++) if (isFree(C, d, p, present)) out.push(d);
  return out;
}

/** The most natural way out for a free part: along its own axis, short, and without turning the work. */
function bestDirection(C: PlanContext, p: number, present: Uint32Array, current: number): { d: number; exit: number; score: number } | null {
  let best: { d: number; exit: number; score: number } | null = null;
  for (const d of C.axial[p] ?? freeDirections(C, p, present)) {
    if (!isFree(C, d, p, present)) continue;
    const exit = exitDistance(C.T, d, [p], present);
    const off = d >> 1 > 2 && !C.axial[p] ? 0.12 : 0;
    const score = exit / C.size + (d === current ? 0 : 0.2) + off;
    if (!best || score < best.score - 1e-6) best = { d, exit, score };
  }
  return best;
}

/** Steps carry the direction index of each move so a plan can be replayed against the table. */
interface Op extends Step { dirs: number[]; second?: { d1: number; s: number; d2: number }; group: number[] }

const margin = (C: PlanContext) => C.size * 0.06;
const pathFor = (C: PlanContext, d: number, exit: number): Vec3[] => [scale(dirOf(C.T, d), exit + margin(C))];

/** Remove everything in `pool` that can come out freely, best step first. Mutates `present`. */
function peel(C: PlanContext, pool: Uint32Array, present: Uint32Array, current: number, until?: (present: Uint32Array) => boolean): { ops: Op[]; current: number } {
  const ops: Op[] = [];
  for (;;) {
    if (until?.(present)) break;
    let pick: { p: number; d: number; exit: number; score: number } | null = null;
    const ready = new Map<number, { d: number; exit: number }>();
    for (const p of bitList(pool)) {
      if (!bitGet(present, p)) continue;
      const b = bestDirection(C, p, present, current);
      if (!b) continue;
      ready.set(p, b);
      const I = C.info[p];
      const score = b.score + (b.d === current ? 0 : 0.5) + (isFastener(I) ? 0 : 0.35) + (I.kind === 'body' ? 0.1 : 0);
      if (!pick || score < pick.score - 1e-6) pick = { p, d: b.d, exit: b.exit, score };
    }
    if (!pick) break;
    // Identical parts that are ready together come out in one operation: four screws, or a ring of magnets.
    const sig = C.info[pick.p].signature, fast = !!C.axial[pick.p];
    const group = [...ready].filter(([p, r]) => C.info[p].signature === sig && (!fast || r.d === pick.d));
    const moves = [], dirs = [];
    for (const [p, r] of group) {
      moves.push({ part: p, path: pathFor(C, r.d, r.exit) });
      dirs.push(r.d);
    }
    for (const [p] of group) bitClear(present, p);
    ops.push({ kind: 'free', tool: toolFor(C.info[pick.p]), dir: dirOf(C.T, pick.d), moves, dirs, group: group.map((g) => g[0]) });
    current = pick.d;
  }
  return { ops, current };
}

/** Clearance test for part p displaced by `at` and then moving along direction d. */
function clearFrom(C: PlanContext, p: number, at: Vec3, d: number, present: Uint32Array, hint: { b: number }): boolean {
  const V = C.view(d >> 1), pos = !(d & 1);
  const shift = { du: dot(at, V.frame.u), dv: dot(at, V.frame.v), dt: dot(at, V.frame.d) };
  const check = (b: number) => {
    const r = testPair(V, p, b, C.tol, false, shift);
    return !r || !(pos ? r.pos : r.neg);
  };
  if (hint.b >= 0 && hint.b !== p && bitGet(present, hint.b) && !check(hint.b)) return false;
  for (const b of bitList(present)) if (b !== p && !check(b)) { hint.b = b; return false; }
  return true;
}

/** Slide sideways, then out: the two-segment motions a drawer, hook or bayonet needs. */
function twoStage(C: PlanContext, present: Uint32Array, budgetMs: number): Op | null {
  const t0 = performance.now(), T = C.T, nd = Math.min(T.axes.length, 9) * 2;
  const order = bitList(present).filter((p) => p !== C.base && !isFastener(C.info[p])).sort((a, b) => C.info[a].volume - C.info[b].volume);
  for (const p of order) {
    const hint = { b: -1 };
    for (let d1 = 0; d1 < nd; d1++) {
      const s = travel(T, d1, p, present);
      if (!(s > C.tol.fit * 6) || s === Infinity) continue;
      for (const f of [0.98, 0.7, 0.45, 0.2]) {
        const at = scale(dirOf(T, d1), s * f);
        for (let d2 = 0; d2 < nd; d2++) {
          if (d1 >> 1 === d2 >> 1) continue;
          if (performance.now() - t0 > budgetMs) return null;
          if (!clearFrom(C, p, at, d2, present, hint)) continue;
          return {
            kind: 'free', tool: toolFor(C.info[p]), dir: dirOf(T, d2), dirs: [d2], group: [p], second: { d1, s: s * f, d2 },
            moves: [{ part: p, path: [at, scale(dirOf(T, d2), exitDistance(T, d2, [p], present) + margin(C))] }],
          };
        }
      }
    }
  }
  return null;
}

/**
 * When no single part can move, find the smallest group that can leave as a unit.
 * For one direction the blocking relation is a directed graph; a strongly connected component
 * that nothing outside blocks is exactly such a group (Wilson & Latombe, 1994).
 */
function bundle(C: PlanContext, present: Uint32Array, current: number): Op | null {
  const T = C.T, nodes = bitList(present);
  let best: { g: number[]; d: number; score: number } | null = null;
  for (let d = 0; d < T.axes.length * 2; d++) {
    const index = new Map<number, number>(), low = new Map<number, number>(), on = new Set<number>(), stack: number[] = [];
    let next = 0;
    const visit = (p: number) => {
      index.set(p, next); low.set(p, next++); stack.push(p); on.add(p);
      const row = blockersOf(T, d, p);
      let sink = true;
      for (const q of nodes) {
        if (q === p || !bitGet(row, q)) continue;
        if (!index.has(q)) { visit(q); low.set(p, Math.min(low.get(p)!, low.get(q)!)); }
        else if (on.has(q)) low.set(p, Math.min(low.get(p)!, index.get(q)!));
      }
      if (low.get(p) !== index.get(p)) return;
      const g: number[] = [];
      for (;;) { const q = stack.pop()!; on.delete(q); g.push(q); if (q === p) break; }
      if (g.length < 2 || g.length >= nodes.length || g.includes(C.base)) return;
      const inside = bitsOf(T.n, g);
      for (const q of g) { const r = blockersOf(T, d, q); for (let w = 0; w < T.words; w++) if (r[w] & present[w] & ~inside[w]) sink = false; }
      if (!sink) return;
      // A screw may travel with a group only if everything it is threaded into comes too.
      for (const q of g) for (let w = 0; w < T.words; w++) if (T.thread[q * T.words + w] & present[w] & ~inside[w]) return;
      const score = g.length + (d === current ? 0 : 0.5) + (d >> 1 > 2 ? 0.5 : 0);
      if (!best || score < best.score) best = { g, d, score };
    };
    for (const p of nodes) if (!index.has(p)) visit(p);
  }
  if (!best) return null;
  const { g, d } = best as { g: number[]; d: number };
  const path = pathFor(C, d, exitDistance(T, d, g, present));
  return { kind: 'bundle', tool: 'hand', dir: dirOf(T, d), dirs: g.map(() => d), group: g, moves: g.map((part) => ({ part, path })) };
}

/** Last resort: pull the least-held part past whatever grips it, and say so. */
function force(C: PlanContext, present: Uint32Array, current: number, clipsOnly: boolean): Op | null {
  let best: { p: number; d: number; score: number; against: number[] } | null = null;
  for (const p of bitList(present)) {
    const I = C.info[p], soft = C.parts[p].flexible || I.kind === 'clip';
    if ((clipsOnly && !soft) || (p === C.base && bitList(present).length > 2)) continue;
    for (let d = 0; d < C.T.axes.length * 2; d++) {
      const against = bitList(blockersOf(C.T, d, p)).filter((b) => bitGet(present, b));
      // A clip may be sprung over the groove it sits in, but not through a second part.
      if (clipsOnly && against.length > 1) continue;
      const area = against.reduce((s, b) => s + holdArea(C.T, d, p, b), 0);
      const reach = exitDistance(C.T, d, [p], present) / C.size;
      const score = area / (I.area || 1) + against.length * 0.3 + (d === current ? 0 : 0.05) + reach * 0.5;
      if (!best || score < best.score) best = { p, d, score, against };
    }
  }
  if (!best) return null;
  const { p, d, against } = best;
  return {
    kind: 'forced', tool: C.info[p].kind === 'clip' ? 'pliers' : 'hand', dir: dirOf(C.T, d), dirs: [d], group: [p], against,
    moves: [{ part: p, path: pathFor(C, d, exitDistance(C.T, d, [p], present)) }],
  };
}

/** Take the whole assembly apart. */
function teardownOps(C: PlanContext, set: Uint32Array, budgetMs = 1500): Op[] {
  const present = set.slice(), ops: Op[] = [];
  let current = -1;
  const pool = set.slice();
  if (bitGet(pool, C.base)) bitClear(pool, C.base);
  const count = () => bitList(present).length;
  while (count() > 1) {
    const r = peel(C, pool, present, current, () => count() <= 1);
    ops.push(...r.ops); current = r.current;
    if (count() <= 1) break;
    const op = force(C, present, current, true) ?? twoStage(C, present, budgetMs) ?? bundle(C, present, current) ?? force(C, present, current, false);
    if (!op) break;
    for (const p of op.group) bitClear(present, p);
    ops.push(op);
    current = op.dirs[0];
    if (op.kind === 'bundle') ops.push(...teardownOps({ ...C, base: biggest(C, op.group) }, bitsOf(C.T.n, op.group), budgetMs));
  }
  return ops;
}

const biggest = (C: PlanContext, g: number[]) => g.reduce((a, b) => (C.info[b].volume > C.info[a].volume ? b : a));

function finish(C: PlanContext, ops: Op[], target: number[] | null, complete: boolean): Plan {
  let toolChanges = 0, reorientations = 0, removals = 0;
  ops.forEach((o, i) => {
    removals += o.kind === 'bundle' ? 1 : o.moves.length;
    if (i && o.tool !== ops[i - 1].tool) toolChanges++;
    if (i && dot(o.dir, ops[i - 1].dir) < 0.99) reorientations++;
  });
  const steps: Step[] = ops.map(({ moves, kind, tool, dir, against }) => ({ moves, kind, tool, dir, ...(against ? { against } : {}) }));
  return { steps, operations: ops.length, euSteps: removals + toolChanges, toolChanges, reorientations, target, complete };
}

export function teardown(C: PlanContext, absent: number[] = []): Plan {
  return finish(C, teardownOps(C, allParts(C, absent)), null, true);
}

export interface RouteOptions { keep?: number[]; absent?: number[]; nodeLimit?: number }

/**
 * Cheapest set of parts to remove so that every target comes free.
 *
 * Each part offers one blocker set per direction. Choosing a direction for the target adds its
 * blockers to the job, each of which then needs a direction of its own. Uniform-cost search over
 * those choices gives the least-work set; circular choices are rejected as they appear.
 */
function searchRoute(C: PlanContext, targets: number[], full: Uint32Array, keep: Uint32Array, nodeLimit: number): Uint32Array | null {
  const { T, info } = C, W = T.words;
  const weight = (p: number, N: Uint32Array, sigs: Set<string>) => {
    if (p === C.base && !targets.includes(p)) return 1.5;
    if (!isFastener(info[p])) return 1;
    return sigs.has(info[p].signature) ? 0.25 : 1;
  };
  const optionCache = new Map<number, { s: Uint32Array }[]>();
  const options = (p: number) => {
    let o = optionCache.get(p);
    if (o) return o;
    const raw: Uint32Array[] = [];
    for (const d of C.axial[p] ?? Array.from({ length: T.axes.length * 2 }, (_, i) => i)) {
      const row = blockersOf(T, d, p), s = new Uint32Array(W);
      let banned = false;
      for (let w = 0; w < W; w++) { s[w] = row[w] & full[w]; if (s[w] & keep[w]) banned = true; }
      if (!banned) raw.push(s);
    }
    const subset = (a: Uint32Array, b: Uint32Array) => a.every((x, w) => (x & ~b[w]) === 0);
    o = raw.filter((s, i) => !raw.some((r, j) => j !== i && subset(r, s) && (!subset(s, r) || j < i))).map((s) => ({ s }));
    optionCache.set(p, o);
    return o;
  };

  interface Node { N: Uint32Array; need: Map<number, Uint32Array>; cost: number }
  const heap: Node[] = [];
  const push = (n: Node) => {
    let i = heap.push(n) - 1;
    while (i > 0) { const q = (i - 1) >> 1; if (heap[q].cost <= heap[i].cost) break; [heap[q], heap[i]] = [heap[i], heap[q]]; i = q; }
  };
  const pop = () => {
    const top = heap[0], end = heap.pop()!;
    if (heap.length) {
      heap[0] = end;
      for (let i = 0; ;) {
        let m = i; const l = 2 * i + 1;
        if (l < heap.length && heap[l].cost < heap[m].cost) m = l;
        if (l + 1 < heap.length && heap[l + 1].cost < heap[m].cost) m = l + 1;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]]; i = m;
      }
    }
    return top;
  };
  const seen = new Set<string>();
  push({ N: bitsOf(T.n, targets), need: new Map(), cost: 0 });
  for (let it = 0; heap.length && it < nodeLimit; it++) {
    const node = pop();
    const open = bitList(node.N).filter((p) => !node.need.has(p));
    if (!open.length) return node.N;
    const key = node.N.join() + '|' + open.join();
    if (seen.has(key)) continue;
    seen.add(key);
    // Branch on the part with the fewest ways out: it constrains the plan most.
    let p = open[0];
    for (const q of open) if (options(q).length < options(p).length) p = q;
    const reaches = (from: Uint32Array): boolean => {
      const todo = bitList(from), done = new Set<number>(todo);
      while (todo.length) {
        const q = todo.pop()!;
        if (q === p) return true;
        const n = node.need.get(q);
        if (n) for (const r of bitList(n)) if (!done.has(r)) { done.add(r); todo.push(r); }
      }
      return false;
    };
    for (const { s } of options(p)) {
      if (reaches(s)) continue;
      const N = node.N.slice();
      const sigs = new Set(bitList(N).map((q) => info[q].signature));
      let cost = node.cost;
      for (const q of bitList(s)) if (!bitGet(N, q)) { cost += weight(q, N, sigs); sigs.add(info[q].signature); bitSet(N, q); }
      const need = new Map(node.need);
      need.set(p, s);
      push({ N, need, cost });
    }
  }
  return null;
}

/** Replay a plan and report whether every step is still possible. */
function replay(C: PlanContext, ops: Op[], full: Uint32Array, targets: number[]): boolean {
  const place = new Int32Array(C.T.n).fill(-1);
  for (const p of bitList(full)) place[p] = 0;
  let next = 1;
  for (const o of ops) {
    const where = place[o.group[0]];
    if (o.group.some((p) => place[p] !== where || where < 0)) return false;
    const here = bitsOf(C.T.n, bitList(full).filter((p) => place[p] === where));
    if (o.kind === 'bundle') {
      for (const p of o.group) bitClear(here, p);
      if (!o.group.every((p) => isFree(C, o.dirs[0], p, here))) return false;
      for (const p of o.group) place[p] = next;
      next++;
      continue;
    }
    for (let i = 0; i < o.group.length; i++) {
      const p = o.group[i];
      bitClear(here, p);
      if (o.second) { if (!clearFrom(C, p, o.moves[i].path[0], o.second.d2, here, { b: -1 })) return false; }
      else if (o.kind === 'forced') { if (bitList(blockersOf(C.T, o.dirs[i], p)).some((b) => bitGet(here, b) && !o.against!.includes(b))) return false; }
      else if (!isFree(C, o.dirs[i], p, here)) return false;
      place[p] = -2;
    }
  }
  return targets.every((t) => place[t] === -2 || bitList(full).filter((p) => place[p] === place[t]).length === 1);
}

/** Drop every step and every single move the target does not depend on. */
function prune(C: PlanContext, ops: Op[], full: Uint32Array, targets: number[]): Op[] {
  let kept = ops;
  for (let i = kept.length - 1; i >= 0; i--) {
    const without = kept.filter((_, j) => j !== i);
    if (replay(C, without, full, targets)) { kept = without; continue; }
    if (kept[i].kind !== 'free') continue;
    for (let m = kept[i].group.length - 1; m >= 0 && kept[i].group.length > 1; m--) {
      const o = kept[i], cut = <X>(a: X[]) => a.filter((_, j) => j !== m);
      const slim = kept.map((q, j) => (j === i ? { ...o, group: cut(o.group), moves: cut(o.moves), dirs: cut(o.dirs) } : q));
      if (replay(C, slim, full, targets)) kept = slim;
    }
  }
  return kept;
}

/** Plan the least work that frees the target parts, leaving everything in `keep` untouched. */
export function route(C: PlanContext, targets: number[], opt: RouteOptions = {}): Plan {
  const full = allParts(C, opt.absent), keep = bitsOf(C.T.n, opt.keep ?? []);
  for (const t of targets) bitClear(keep, t);
  const N = searchRoute(C, targets, full, keep, opt.nodeLimit ?? 6000);
  if (N) {
    const present = full.slice();
    const { ops } = peel(C, N, present, -1, (pr) => targets.every((t) => !bitGet(pr, t)));
    if (targets.every((t) => !bitGet(present, t))) return finish(C, prune(C, ops, full, targets), targets, true);
  }
  // No sequence of single straight removals works, so cut the full teardown down to what the target needs.
  const all = teardownOps({ ...C, base: targets.includes(C.base) ? -1 : C.base }, full, 500);
  if (replay(C, all, full, targets)) {
    const ops = prune(C, all, full, targets);
    const touched = ops.some((o) => o.group.some((p) => bitGet(keep, p)));
    return finish(C, ops, targets, !touched);
  }
  return finish(C, [], targets, false);
}

/** Displacement of every part after `done` steps, `frac` of the way through the next. */
export function poseAt(plan: Plan, n: number, done: number, out = new Float32Array(n * 3)): Float32Array {
  out.fill(0);
  const whole = Math.floor(done), frac = done - whole;
  plan.steps.forEach((s, i) => {
    if (i > whole || (i === whole && frac === 0)) return;
    for (const m of s.moves) {
      const L = m.path.reduce((x, p) => x + Math.hypot(...p), 0);
      let left = i < whole ? L : L * frac;
      let at: Vec3 = [0, 0, 0];
      for (const seg of m.path) {
        const l = Math.hypot(...seg);
        if (l === 0) continue;
        const f = Math.min(1, left / l);
        at = add(at, scale(seg, f)); left -= l * f;
        if (left <= 0) break;
      }
      out[m.part * 3] += at[0]; out[m.part * 3 + 1] += at[1]; out[m.part * 3 + 2] += at[2];
    }
  });
  return out;
}
