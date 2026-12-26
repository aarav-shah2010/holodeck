import type { Vec3 } from '../geometry/math.ts';

/** Column-major 4x4 matrices, as WebGPU expects. */
export type Mat4 = Float32Array;
export type Quat = [number, number, number, number]; // x, y, z, w

export const identity = (): Mat4 => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

export function mul(a: Mat4, b: Mat4, o: Mat4 = new Float32Array(16)): Mat4 {
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    TMP[c * 4 + r] = s;
  }
  o.set(TMP);
  return o;
}
const TMP = new Float64Array(16);

export const qIdentity = (): Quat => [0, 0, 0, 1];
export function qAxis(axis: Vec3, angle: number): Quat {
  const l = Math.hypot(...axis) || 1, s = Math.sin(angle / 2) / l;
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
}
export function qMul(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}
export const qNorm = (q: Quat): Quat => { const l = Math.hypot(...q) || 1; return [q[0] / l, q[1] / l, q[2] / l, q[3] / l]; };
export function qSlerp(a: Quat, b: Quat, t: number): Quat {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const s = d < 0 ? -1 : 1; d *= s;
  let p = 1 - t, q = t;
  if (d < 0.9995) { const w = Math.acos(d), n = Math.sin(w); p = Math.sin((1 - t) * w) / n; q = Math.sin(t * w) / n; }
  return qNorm([a[0] * p + b[0] * q * s, a[1] * p + b[1] * q * s, a[2] * p + b[2] * q * s, a[3] * p + b[3] * q * s]);
}
export function qRotate(q: Quat, v: Vec3): Vec3 {
  const [x, y, z, w] = q, tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx];
}

/** Translation * rotation * uniform scale. */
export function compose(t: Vec3, q: Quat, s = 1, o: Mat4 = new Float32Array(16)): Mat4 {
  const [x, y, z, w] = q;
  o[0] = (1 - 2 * (y * y + z * z)) * s; o[1] = 2 * (x * y + z * w) * s; o[2] = 2 * (x * z - y * w) * s; o[3] = 0;
  o[4] = 2 * (x * y - z * w) * s; o[5] = (1 - 2 * (x * x + z * z)) * s; o[6] = 2 * (y * z + x * w) * s; o[7] = 0;
  o[8] = 2 * (x * z + y * w) * s; o[9] = 2 * (y * z - x * w) * s; o[10] = (1 - 2 * (x * x + y * y)) * s; o[11] = 0;
  o[12] = t[0]; o[13] = t[1]; o[14] = t[2]; o[15] = 1;
  return o;
}
export const apply = (m: Mat4, p: Vec3): Vec3 => [
  m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
  m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
  m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
];
export const applyDir = (m: Mat4, p: Vec3): Vec3 => [
  m[0] * p[0] + m[4] * p[1] + m[8] * p[2], m[1] * p[0] + m[5] * p[1] + m[9] * p[2], m[2] * p[0] + m[6] * p[1] + m[10] * p[2],
];
/** Inverse of a rotation + uniform scale + translation matrix. */
export function invertRigid(m: Mat4, o: Mat4 = new Float32Array(16)): Mat4 {
  const s2 = m[0] * m[0] + m[1] * m[1] + m[2] * m[2] || 1, [x, y, z] = [m[12], m[13], m[14]];
  const r = [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0].map((v) => v / s2);
  o.set(r);
  o[12] = -(r[0] * x + r[4] * y + r[8] * z); o[13] = -(r[1] * x + r[5] * y + r[9] * z); o[14] = -(r[2] * x + r[6] * y + r[10] * z); o[15] = 1;
  return o;
}
/** Orthographic light matrix looking along `dir`, covering a sphere. Depth 0 at the light, 1 at the far side. */
export function lightMatrix(centre: Vec3, radius: number, dir: Vec3): Mat4 {
  const l = Math.hypot(...dir), d: Vec3 = [dir[0] / l, dir[1] / l, dir[2] / l], up: Vec3 = Math.abs(d[1]) > 0.95 ? [0, 0, 1] : [0, 1, 0];
  let r: Vec3 = [up[1] * d[2] - up[2] * d[1], up[2] * d[0] - up[0] * d[2], up[0] * d[1] - up[1] * d[0]];
  const rl = Math.hypot(...r); r = [r[0] / rl, r[1] / rl, r[2] / rl];
  const u: Vec3 = [d[1] * r[2] - d[2] * r[1], d[2] * r[0] - d[0] * r[2], d[0] * r[1] - d[1] * r[0]], k = 1 / radius, h = 0.5 / radius;
  const dt = (a: Vec3) => a[0] * centre[0] + a[1] * centre[1] + a[2] * centre[2];
  return new Float32Array([r[0] * k, u[0] * k, d[0] * h, 0, r[1] * k, u[1] * k, d[1] * h, 0, r[2] * k, u[2] * k, d[2] * h, 0, -dt(r) * k, -dt(u) * k, 0.5 - dt(d) * h, 1]);
}
