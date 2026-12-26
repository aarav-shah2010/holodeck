import { cross, dot, norm, sub, type Vec3 } from '../geometry/math.ts';
import { mul, type Mat4 } from './mat4.ts';

/**
 * World space is physical space. The origin is the centre of the on-screen window, one unit is one
 * millimetre on the desk, +x is the viewer's right, +y is up and +z comes out of the glass.
 */

/** Asymmetric frustum from the eye through a w x h mm window in the plane z = 0. Reversed depth: 1 near, 0 far. */
export function windowProjection(eye: Vec3, w: number, h: number, near: number, far: number): Mat4 {
  const d = eye[2], l = (-w / 2 - eye[0]) / d, r = (w / 2 - eye[0]) / d, b = (-h / 2 - eye[1]) / d, t = (h / 2 - eye[1]) / d;
  const x = 2 / (r - l), y = 2 / (t - b), A = (r + l) / (r - l), B = (t + b) / (t - b), k = near / (far - near);
  // Frustum multiplied by a translation of -eye.
  return new Float32Array([
    x, 0, 0, 0, 0, y, 0, 0, A, B, k, -1,
    -x * eye[0] - A * d, -y * eye[1] - B * d, -k * d + far * k, d,
  ]);
}

/**
 * Kooima's generalised form for a screen with any position and orientation, from its lower-left, lower-right
 * and upper-left corners. The app uses the aligned form above. This one is the independent check in the tests
 * and serves tilted or multiple displays.
 */
export function generalProjection(pa: Vec3, pb: Vec3, pc: Vec3, eye: Vec3, near: number, far: number): Mat4 {
  const vr = norm(sub(pb, pa)), vu = norm(sub(pc, pa)), vn = norm(cross(vr, vu));
  const va = sub(pa, eye), vb = sub(pb, eye), vc = sub(pc, eye), d = -dot(vn, va), n = near / d;
  const l = dot(vr, va) * n, r = dot(vr, vb) * n, b = dot(vu, va) * n, t = dot(vu, vc) * n, k = near / (far - near);
  const P = new Float32Array([2 * near / (r - l), 0, 0, 0, 0, 2 * near / (t - b), 0, 0, (r + l) / (r - l), (t + b) / (t - b), k, -1, 0, 0, far * k, 0]);
  const M = new Float32Array([vr[0], vu[0], vn[0], 0, vr[1], vu[1], vn[1], 0, vr[2], vu[2], vn[2], 0, -dot(vr, eye), -dot(vu, eye), -dot(vn, eye), 1]);
  return mul(P, M);
}

/** Where the line from the eye to p crosses the glass, in mm. This is where p must be drawn. */
export function throughGlass(eye: Vec3, p: Vec3): [number, number] {
  const t = eye[2] / (eye[2] - p[2]);
  return [eye[0] + (p[0] - eye[0]) * t, eye[1] + (p[1] - eye[1]) * t];
}

export function project(m: Mat4, p: Vec3): Vec3 {
  const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
  return [(m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w, (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w, (m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]) / w];
}

/** Eye positions outside this region give an extreme or inverted frustum. */
export function safeEye(e: Vec3): Vec3 {
  const z = Math.min(2500, Math.max(180, Number.isFinite(e[2]) ? e[2] : 600)), lim = z * 1.6, c = (v: number) => Math.min(lim, Math.max(-lim, Number.isFinite(v) ? v : 0));
  return [c(e[0]), c(e[1]), z];
}
