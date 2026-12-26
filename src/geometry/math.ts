export type Vec3 = [number, number, number];

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0],
];
export const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: Vec3): Vec3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

/** Right-handed orthonormal frame whose third axis is `d`. */
export function frameOf(d: Vec3): { u: Vec3; v: Vec3; d: Vec3 } {
  const n = norm(d);
  const up: Vec3 = Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const u = norm(cross(up, n));
  return { u, v: cross(n, u), d: n };
}

/** Eigen decomposition of a symmetric 3x3 matrix (Jacobi). Columns of `vectors` are eigenvectors. */
export function eigenSym3(m: number[][]): { values: Vec3; vectors: [Vec3, Vec3, Vec3] } {
  const a = m.map((r) => r.slice());
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 24; sweep++) {
    const off = a[0][1] ** 2 + a[0][2] ** 2 + a[1][2] ** 2;
    if (off < 1e-22 * (a[0][0] ** 2 + a[1][1] ** 2 + a[2][2] ** 2 + 1e-300)) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (a[p][q] === 0) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = (th >= 0 ? 1 : -1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) { const x = a[k][p], y = a[k][q]; a[k][p] = c * x - s * y; a[k][q] = s * x + c * y; }
      for (let k = 0; k < 3; k++) { const x = a[p][k], y = a[q][k]; a[p][k] = c * x - s * y; a[q][k] = s * x + c * y; }
      for (let k = 0; k < 3; k++) { const x = v[k][p], y = v[k][q]; v[k][p] = c * x - s * y; v[k][q] = s * x + c * y; }
    }
  }
  return {
    values: [a[0][0], a[1][1], a[2][2]],
    vectors: [0, 1, 2].map((i) => [v[0][i], v[1][i], v[2][i]] as Vec3) as [Vec3, Vec3, Vec3],
  };
}

/* ---- Bit sets over parts, stored as Uint32Array ---- */
export const wordsFor = (n: number) => (n + 31) >>> 5;
export const bitGet = (s: Uint32Array, i: number) => (s[i >>> 5] >>> (i & 31)) & 1;
export const bitSet = (s: Uint32Array, i: number) => { s[i >>> 5] |= 1 << (i & 31); };
export const bitClear = (s: Uint32Array, i: number) => { s[i >>> 5] &= ~(1 << (i & 31)); };
export function bitList(s: Uint32Array): number[] {
  const out: number[] = [];
  for (let w = 0; w < s.length; w++) {
    let x = s[w];
    while (x) { const b = 31 - Math.clz32(x & -x); out.push(w * 32 + b); x &= x - 1; }
  }
  return out;
}
export function bitsOf(n: number, items: Iterable<number>): Uint32Array {
  const s = new Uint32Array(wordsFor(n));
  for (const i of items) bitSet(s, i);
  return s;
}
