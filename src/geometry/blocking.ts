import { bitGet, frameOf, scale, wordsFor, type Vec3 } from './math.ts';
import { project, rasterSpans, type Projected, type Spans } from './spans.ts';
import type { Part, PartInfo } from './types.ts';

export interface Tolerance {
  /** Overlaps narrower than twice this are modelling noise, not contact (mm). */
  fit: number;
  /** Rest-state interpenetration narrower than twice this is a thread or press fit (mm). */
  thread: number;
  /** Depth slack for touching faces (mm). */
  depth: number;
}

export function defaultTolerance(parts: PartInfo[]): Tolerance {
  const lo = [0, 1, 2].map((k) => Math.min(...parts.map((p) => p.min[k])));
  const hi = [0, 1, 2].map((k) => Math.max(...parts.map((p) => p.max[k])));
  const fit = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) * 0.0008;
  return { fit, thread: fit * 4, depth: fit * 0.35 };
}

const GRID = 320;
const FINE = 56;

export interface AxisView {
  axis: Vec3; ou: number; ov: number; px: number;
  frame: { u: Vec3; v: Vec3; d: Vec3 };
  proj: Projected[]; spans: Spans[];
}

export function viewAlong(parts: Part[], axis: Vec3): AxisView {
  const frame = frameOf(axis);
  const proj = parts.map((p) => project(p.mesh, frame));
  const ou = Math.min(...proj.map((p) => p.u0)), ov = Math.min(...proj.map((p) => p.v0));
  const px = Math.max(Math.max(...proj.map((p) => p.u1)) - ou, Math.max(...proj.map((p) => p.v1)) - ov, 1e-9) / GRID;
  const spans = proj.map((P) => {
    const x0 = Math.floor((P.u0 - ou) / px), y0 = Math.floor((P.v0 - ov) / px);
    const w = Math.ceil((P.u1 - ou) / px) - x0 + 1, h = Math.ceil((P.v1 - ov) / px) - y0 + 1;
    return rasterSpans(P, ou, ov, px, x0, y0, w, h);
  });
  return { axis, ou, ov, px, frame, proj, spans };
}

/** Displacement of part A in the view's own frame (mm). */
export interface Shift { du: number; dv: number; dt: number }

/** What stops A from sliding along +d and -d, given B. Distances in mm, areas in mm². */
export interface PairResult { pos: boolean; neg: boolean; posGap: number; negGap: number; posArea: number; negArea: number; clash: boolean; shared: number }

const M = { posStrict: 1, negStrict: 2, posAny: 4, negAny: 8, overlap: 16 } as const;

interface Scan { mask: Uint8Array; pg: Float32Array; ng: Float32Array; w: number; h: number; x0: number; y0: number; any: number }

let scratch = { mask: new Uint8Array(0), pg: new Float32Array(0), ng: new Float32Array(0) };

/** Compare two span images ray by ray. `di, dj, dt` displace A without rasterising it again. */
function scan(A: Spans, B: Spans, eps: number, di: number, dj: number, dt: number): Scan | null {
  const x0 = Math.max(A.x0 + di, B.x0), y0 = Math.max(A.y0 + dj, B.y0);
  const w = Math.min(A.x0 + di + A.w, B.x0 + B.w) - x0, h = Math.min(A.y0 + dj + A.h, B.y0 + B.h) - y0;
  if (w <= 0 || h <= 0) return null;
  if (scratch.mask.length < w * h) scratch = { mask: new Uint8Array(w * h * 2), pg: new Float32Array(w * h * 2), ng: new Float32Array(w * h * 2) };
  const { mask, pg, ng } = scratch;
  let any = 0;
  for (let j = 0; j < h; j++) {
    let qa = (y0 + j - dj - A.y0) * A.w + (x0 - di - A.x0), qb = (y0 + j - B.y0) * B.w + (x0 - B.x0), q = j * w;
    for (let i = 0; i < w; i++, qa++, qb++, q++) {
      let m = 0, gp = Infinity, gn = Infinity;
      const a0 = A.offs[qa], a1 = A.offs[qa + 1], b0 = B.offs[qb], b1 = B.offs[qb + 1];
      if (a0 !== a1 && b0 !== b1) {
        const first = A.a[a0] + dt, last = A.b[a1 - 1] + dt;
        for (let b = b0; b < b1; b++) {
          const bs = B.a[b], be = B.b[b];
          let overlap = false;
          for (let a = a0; a < a1; a++) {
            const as = A.a[a] + dt, ae = A.b[a] + dt;
            if (Math.min(ae, be) - Math.max(as, bs) > eps) { overlap = true; continue; }
            if (bs >= ae - eps) gp = Math.min(gp, Math.max(0, bs - ae));
            else gn = Math.min(gn, Math.max(0, as - be));
          }
          if (overlap) m |= M.posAny | M.negAny | M.overlap;
          else {
            if (be > first + eps) m |= M.posStrict | M.posAny;
            if (bs < last - eps) m |= M.negStrict | M.negAny;
          }
        }
      }
      mask[q] = m; pg[q] = gp; ng[q] = gn; any |= m;
    }
  }
  return { mask, pg, ng, w, h, x0, y0, any };
}

let dp = new Uint16Array(0);
/** Side of the largest all-set square for one mask bit. The narrow parts of a region never pass. */
function largestSquare(s: Scan, bit: number): number {
  const { w, h, mask } = s;
  if (dp.length < w + 1) dp = new Uint16Array(w * 2 + 2);
  dp.fill(0, 0, w + 1);
  let best = 0;
  for (let j = 0; j < h; j++) {
    let diag = 0;
    for (let i = 1; i <= w; i++) {
      const up = dp[i];
      if (mask[j * w + i - 1] & bit) { const v = Math.min(up, dp[i - 1], diag) + 1; dp[i] = v; if (v > best) best = v; }
      else dp[i] = 0;
      diag = up;
    }
  }
  return best;
}

/** First contact distance, ignoring slivers: a 2x2 patch must agree before it counts. */
function firstContact(s: Scan, g: Float32Array, bit: number): number {
  let best = Infinity, thin = Infinity;
  for (let j = 0; j < s.h; j++) for (let i = 0; i < s.w; i++) {
    const q = j * s.w + i;
    if (!(s.mask[q] & bit)) continue;
    thin = Math.min(thin, g[q]);
    if (i + 1 < s.w && j + 1 < s.h) best = Math.min(best, Math.max(g[q], g[q + 1], g[q + s.w], g[q + s.w + 1]));
  }
  return best < Infinity ? best : thin < Infinity ? thin : 0;
}

/**
 * Decide whether A is blocked by B along ±d.
 * The coarse image settles nearly every pair. Regions only a pixel or two wide are re-examined
 * through small high-resolution windows, so a 0.4 mm lip and a 0.1 mm facet mismatch are told apart.
 */
export function testPair(V: AxisView, ia: number, ib: number, tol: Tolerance, threaded: boolean, shift?: Shift): PairResult | null {
  const sh = shift ?? { du: 0, dv: 0, dt: 0 };
  const s = scan(V.spans[ia], V.spans[ib], tol.depth, Math.round(sh.du / V.px), Math.round(sh.dv / V.px), sh.dt);
  if (!s || !s.any) return null;
  const px = V.px, res: PairResult = { pos: false, neg: false, posGap: Infinity, negGap: Infinity, posArea: 0, negArea: 0, clash: false, shared: 0 };
  if (threaded && s.any & M.overlap) for (let i = 0; i < s.w * s.h; i++) if (s.mask[i] & M.overlap) res.shared += px * px;
  res.clash = (s.any & M.overlap) !== 0 && (largestSquare(s, M.overlap) - 1) * px >= 2 * tol.thread;
  const ask: { strict: number; anyBit: number; dir: 'pos' | 'neg' }[] = [
    { strict: M.posStrict, anyBit: M.posAny, dir: 'pos' }, { strict: M.negStrict, anyBit: M.negAny, dir: 'neg' },
  ];
  const open: typeof ask = [];
  for (const q of ask) {
    if (!(s.any & q.anyBit)) continue;
    const wide = (bit: number, r: number) => (s.any & bit) !== 0 && (largestSquare(s, bit) - 1) * px >= 2 * r;
    if (wide(q.strict, tol.fit) || (!threaded && wide(q.anyBit, tol.thread))) res[q.dir] = true;
    else if ((s.any & q.strict) || !threaded) open.push(q);
  }
  // Keep coarse gaps and areas before the scratch buffers are reused.
  for (const q of ask) {
    if (!(s.any & q.anyBit)) continue;
    let n = 0;
    for (let i = 0; i < s.w * s.h; i++) if (s.mask[i] & q.anyBit) n++;
    const bit = s.any & q.strict ? q.strict : q.anyBit;
    if (q.dir === 'pos') { res.posArea = n * px * px; res.posGap = firstContact(s, s.pg, bit); }
    else { res.negArea = n * px * px; res.negGap = firstContact(s, s.ng, bit); }
  }
  if (open.length) {
    const fine = tol.fit / 1.5;
    if (fine < px) {
      const cells: { x: number; y: number; n: number }[] = [];
      const bits = open.reduce((m, q) => m | q.strict | (threaded ? 0 : q.anyBit), 0);
      for (let j = 0; j < s.h; j++) for (let i = 0; i < s.w; i++) {
        if (!(s.mask[j * s.w + i] & bits)) continue;
        let n = 0;
        for (let y = Math.max(0, j - 1); y <= Math.min(s.h - 1, j + 1); y++)
          for (let x = Math.max(0, i - 1); x <= Math.min(s.w - 1, i + 1); x++) if (s.mask[y * s.w + x] & bits) n++;
        cells.push({ x: s.x0 + i, y: s.y0 + j, n });
      }
      cells.sort((a, b) => b.n - a.n);
      const picked: typeof cells = [], reach = (FINE * fine) / px / 2;
      for (const c of cells) {
        if (picked.length >= 7) break;
        if (picked.every((p) => Math.abs(p.x - c.x) > reach || Math.abs(p.y - c.y) > reach)) picked.push(c);
      }
      for (const c of picked) {
        const left = open.filter((q) => !res[q.dir]);
        if (!left.length) break;
        const cu = V.ou + (c.x + 0.5) * px, cv = V.ov + (c.y + 0.5) * px;
        const x0 = Math.round((cu - V.ou) / fine - FINE / 2), y0 = Math.round((cv - V.ov) / fine - FINE / 2);
        const B = rasterSpans(V.proj[ib], V.ou, V.ov, fine, x0, y0, FINE, FINE);
        const A = rasterSpans(V.proj[ia], V.ou - sh.du, V.ov - sh.dv, fine, x0, y0, FINE, FINE);
        const f = scan(A, B, tol.depth, 0, 0, sh.dt);
        if (!f) continue;
        for (const q of left) {
          if ((largestSquare(f, q.strict) - 1) * fine >= 2 * tol.fit - 1e-9) res[q.dir] = true;
          else if (!threaded && (largestSquare(f, q.anyBit) - 1) * fine >= 2 * tol.thread) res[q.dir] = true;
        }
      }
    } else for (const q of open) if (largestSquare(s, q.strict) >= 2) res[q.dir] = true;
  }
  return res;
}

/**
 * The compiled assembly. For every motion direction it stores which parts stand in the way of
 * which, so any question about removal order becomes a handful of bitwise operations.
 */
export interface BlockingTable {
  n: number; words: number;
  axes: Vec3[];
  /** Direction 2k is +axes[k], 2k+1 is -axes[k]. bits[(dir*n + part)*words ...] = parts blocking it. */
  bits: Uint32Array;
  /** Per axis and ordered pair (a, b): distance a can travel along +axis before touching b. */
  gap: Float32Array;
  /** Per axis and ordered pair (a, b): contact area seen along +axis. */
  hold: Float32Array;
  /** Row f: parts that screw f is threaded into. */
  thread: Uint32Array;
  /** Per axis: pairs whose solids overlap over a wide area when seen along it. */
  clash: Uint32Array;
  /** Per axis and part: u0, u1, v0, v1, t0, t1. */
  boxes: Float32Array;
}

export const dirOf = (T: BlockingTable, d: number): Vec3 => (d & 1 ? scale(T.axes[d >> 1], -1) : T.axes[d >> 1]);

export function emptyTable(n: number, axes: Vec3[]): BlockingTable {
  const words = wordsFor(n), k = axes.length;
  return {
    n, words, axes, bits: new Uint32Array(2 * k * n * words), gap: new Float32Array(k * n * n).fill(Infinity),
    hold: new Float32Array(k * n * n), boxes: new Float32Array(k * n * 6), clash: new Uint32Array(k * n * words), thread: new Uint32Array(n * words),
  };
}

const parallel = (a: Vec3, b: Vec3) => Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) > 0.999;

/** Fill in the rows for one axis. Axes are independent, so workers can split them. */
export function compileAxis(T: BlockingTable, k: number, parts: Part[], info: PartInfo[], tol: Tolerance): AxisView {
  const V = viewAlong(parts, T.axes[k]), { n, words } = T;
  for (let i = 0; i < n; i++) {
    const P = V.proj[i];
    T.boxes.set([P.u0, P.u1, P.v0, P.v1, P.t0, P.t1], (k * n + i) * 6);
  }
  const turned = info.map((p) => (p.kind === 'screw' || p.kind === 'nut') && !!p.axis && parallel(p.axis, T.axes[k]));
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
    const r = testPair(V, a, b, tol, turned[a] || turned[b]);
    if (!r) continue;
    if (r.clash) T.clash[(k * n + a) * words + (b >>> 5)] |= 1 << (b & 31);
    for (const [f, g] of [[a, b], [b, a]]) if (turned[f] && info[f].kind === 'screw' && r.shared > 0.15 * info[f].radius ** 2) T.thread[f * words + (g >>> 5)] |= 1 << (g & 31);
    const row = (dir: number, p: number) => (dir * n + p) * words;
    if (r.pos) {
      T.bits[row(2 * k, a) + (b >>> 5)] |= 1 << (b & 31);
      T.bits[row(2 * k + 1, b) + (a >>> 5)] |= 1 << (a & 31);
      T.gap[(k * n + a) * n + b] = r.posGap; T.hold[(k * n + a) * n + b] = r.posArea;
    }
    if (r.neg) {
      T.bits[row(2 * k + 1, a) + (b >>> 5)] |= 1 << (b & 31);
      T.bits[row(2 * k, b) + (a >>> 5)] |= 1 << (a & 31);
      T.gap[(k * n + b) * n + a] = r.negGap; T.hold[(k * n + b) * n + a] = r.negArea;
    }
  }
  return V;
}

/**
 * A thread is a two-way bond: the screw can be driven out, but the part it bites into cannot slide
 * off it. Models that draw threads as clearance holes show no overlap, so there the grip is taken
 * to be the snug part nearest the screw's tip.
 */
export function bindThreads(T: BlockingTable, info: PartInfo[]): void {
  const { n, words } = T;
  info.forEach((I, f) => {
    if (I.kind !== 'screw' || !I.axis) return;
    const row = T.thread.subarray(f * words, (f + 1) * words);
    if (row.every((x) => x === 0)) {
      const k = T.axes.findIndex((a) => parallel(a, I.axis!));
      const side = T.axes.findIndex((a) => Math.abs(a[0] * I.axis![0] + a[1] * I.axis![1] + a[2] * I.axis![2]) < 0.05);
      if (k < 0 || side < 0) return;
      const up = T.axes[k][0] * I.axis[0] + T.axes[k][1] * I.axis[1] + T.axes[k][2] * I.axis[2] > 0;
      let best = -1, tip = Infinity;
      for (let g = 0; g < n; g++) {
        if (g === f || !bitGet(blockersOf(T, 2 * side, f), g) || !bitGet(blockersOf(T, 2 * side + 1, f), g)) continue;
        if (T.gap[(side * n + f) * n + g] + T.gap[(side * n + g) * n + f] > I.radius) continue;
        const t = up ? T.boxes[(k * n + g) * 6 + 4] : -T.boxes[(k * n + g) * 6 + 5];
        if (t < tip) { tip = t; best = g; }
      }
      if (best < 0) return;
      row[best >>> 5] |= 1 << (best & 31);
    }
    for (let g = 0; g < n; g++) if (bitGet(row, g)) for (let d = 0; d < T.axes.length * 2; d++) {
      const at = (d * n + g) * words + (f >>> 5);
      if (T.bits[at] & (1 << (f & 31))) continue;
      T.bits[at] |= 1 << (f & 31);
      const i = d & 1 ? ((d >> 1) * n + f) * n + g : ((d >> 1) * n + g) * n + f;
      T.gap[i] = 0; T.hold[i] = Math.PI * I.radius ** 2;
    }
  });
}

export const blockersOf = (T: BlockingTable, dir: number, part: number) =>
  T.bits.subarray((dir * T.n + part) * T.words, (dir * T.n + part + 1) * T.words);

/** Distance `a` can move along direction `dir` before it touches a present part. */
export function travel(T: BlockingTable, dir: number, a: number, present: Uint32Array): number {
  const k = dir >> 1, row = blockersOf(T, dir, a);
  let g = Infinity;
  for (let b = 0; b < T.n; b++) if (bitGet(row, b) && bitGet(present, b))
    g = Math.min(g, dir & 1 ? T.gap[(k * T.n + b) * T.n + a] : T.gap[(k * T.n + a) * T.n + b]);
  return g;
}

export function holdArea(T: BlockingTable, dir: number, a: number, b: number): number {
  const k = dir >> 1;
  return dir & 1 ? T.hold[(k * T.n + b) * T.n + a] : T.hold[(k * T.n + a) * T.n + b];
}

/** Distance along `dir` after which `group` has cleared every present part it passes. */
export function exitDistance(T: BlockingTable, dir: number, group: number[], present: Uint32Array): number {
  const k = dir >> 1, B = T.boxes, inGroup = new Set(group);
  let far = 0;
  for (const a of group) {
    const i = (k * T.n + a) * 6;
    for (let b = 0; b < T.n; b++) {
      if (inGroup.has(b) || !bitGet(present, b)) continue;
      const j = (k * T.n + b) * 6;
      if (B[i] >= B[j + 1] || B[i + 1] <= B[j] || B[i + 2] >= B[j + 3] || B[i + 3] <= B[j + 2]) continue;
      far = Math.max(far, dir & 1 ? B[i + 5] - B[j + 4] : B[j + 5] - B[i + 4]);
    }
  }
  return far;
}

export function compile(parts: Part[], info: PartInfo[], axes: Vec3[], tol = defaultTolerance(info), progress?: (f: number) => void): BlockingTable {
  const T = emptyTable(parts.length, axes);
  axes.forEach((_, k) => { compileAxis(T, k, parts, info, tol); progress?.((k + 1) / axes.length); });
  bindThreads(T, info);
  return T;
}

/** Pairs that occupy the same space at rest. Threads and press fits look thin from at least one side, so they do not count. */
export function clashes(T: BlockingTable): [number, number][] {
  const out: [number, number][] = [];
  for (let a = 0; a < T.n; a++) for (let b = a + 1; b < T.n; b++) {
    let all = true;
    for (let k = 0; k < Math.min(3, T.axes.length) && all; k++) all = !!bitGet(T.clash.subarray((k * T.n + a) * T.words, (k * T.n + a + 1) * T.words), b);
    if (all) out.push([a, b]);
  }
  return out;
}
