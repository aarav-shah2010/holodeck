import { add, cross, dot, norm, type Vec3 } from '../geometry/math.ts';
import type { Calibration } from './calibration.ts';

type P2 = [number, number];
/** Landmarks in normalised image coordinates, origin top left, image not mirrored. */
export interface Face { eyes?: [P2, P2]; mouth?: P2; confidence?: number }
export interface Hand { side: string; confidence: number; points: Record<string, [number, number, number]> }

/**
 * Scale (pixels per mm) of a triangle seen under weak perspective, for any head rotation.
 * Three points fix it uniquely (Alter 1994). Using eye spacing alone would read every head turn as leaning back.
 */
export function triangleScale(model: Vec3, image: Vec3): number {
  const [A, B, C] = model, [x, y, z] = image;
  const a = (A + B + C) * (-A + B + C) * (A - B + C) * (A + B - C);
  const b = x * x * (-A * A + B * B + C * C) + y * y * (A * A - B * B + C * C) + z * z * (A * A + B * B - C * C);
  const c = (x + y + z) * (-x + y + z) * (x - y + z) * (x + y - z);
  return Math.sqrt((b + Math.sqrt(Math.max(0, b * b - a * c))) / a);
}

const dist = (a: P2, b: P2, aspect: number) => Math.hypot(a[0] - b[0], (a[1] - b[1]) / aspect);

/**
 * Image points as seen by a virtual camera turned to look straight at their centre. Weak perspective holds there,
 * but not off to one side, where a small tilt of the head would otherwise pass for a change of distance.
 */
export function centred(pts: P2[], cal: Calibration, aspect: number): P2[] {
  const rays = pts.map((p): Vec3 => [(p[0] - 0.5) / cal.focal, (p[1] - 0.5) / aspect / cal.focal, 1]);
  const d = norm(rays.reduce((s, r) => add(s, norm(r)), [0, 0, 0] as Vec3)), u = norm(cross([0, 1, 0], d)), v = cross(d, u);
  return rays.map((r) => { const z = dot(r, d); return [dot(r, u) / z, dot(r, v) / z]; });
}

/** Distance in mm from the camera to the viewer's face. */
export function faceRange(f: Face, cal: Calibration, aspect: number): number | null {
  if (!f.eyes) return null;
  if (dist(f.eyes[0], f.eyes[1], aspect) < 0.005) return null;
  const [a, b, m] = centred(f.mouth ? [...f.eyes, f.mouth] : f.eyes, cal, aspect), e = dist(a, b, 1);
  if (!m) return cal.ipd / e;
  const side = Math.hypot(cal.ipd / 2, cal.ipd * cal.faceRatio), s = triangleScale([cal.ipd, side, side], [e, dist(a, m, 1), dist(b, m, 1)]);
  return 1 / (Number.isFinite(s) && s > 0 ? s : e / cal.ipd);
}

/** A point seen by the camera at a known range, in display coordinates. The camera faces the viewer, so x flips. */
export function fromCamera(p: P2, range: number, cal: Calibration, camera: Vec3, aspect: number): Vec3 {
  const rx = (p[0] - 0.5) / cal.focal, ry = (p[1] - 0.5) / aspect / cal.focal, z = range / Math.hypot(rx, ry, 1), x = -rx * z, y = -ry * z, c = Math.cos(cal.tilt), s = Math.sin(cal.tilt);
  return [camera[0] + x, camera[1] + y * c + z * s, camera[2] + z * c - y * s];
}

/** The point midway between the viewer's eyes, in mm from the display centre. */
export function eyePosition(f: Face, cal: Calibration, camera: Vec3, aspect: number): Vec3 | null {
  const r = faceRange(f, cal, aspect);
  if (!r || !f.eyes || r < 120 || r > 4000) return null;
  return fromCamera([(f.eyes[0][0] + f.eyes[1][0]) / 2, (f.eyes[0][1] + f.eyes[1][1]) / 2], r, cal, camera, aspect);
}

export function median(v: number[]): number { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length ? (s.length & 1 ? s[m] : (s[m - 1] + s[m]) / 2) : NaN; }

/** Solves focal length and face shape from frames taken while the viewer faces the camera at a known distance. */
export function solveDistance(faces: Face[], mm: number, ipd: number, aspect: number): { focal: number; faceRatio: number; spread: number } | null {
  const e: number[] = [], r: number[] = [];
  for (const f of faces) if (f.eyes && f.mouth) {
    const d = dist(f.eyes[0], f.eyes[1], aspect), m: P2 = [(f.eyes[0][0] + f.eyes[1][0]) / 2, (f.eyes[0][1] + f.eyes[1][1]) / 2];
    if (d > 0.01) { e.push(d); r.push(dist(m, f.mouth, aspect) / d); }
  }
  if (e.length < 8) return null;
  const d = median(e), focal = d / ipd * mm, spread = median(e.map((v) => Math.abs(v - d))) / d, faceRatio = median(r);
  return focal > 0.3 && focal < 3 && spread < 0.04 && faceRatio > 0.6 && faceRatio < 1.6 ? { focal, faceRatio, spread } : null;
}

/** Camera tilt from a moment when the viewer's eyes are level with the camera. */
export const solveTilt = (eyeY: number, focal: number, aspect: number) => Math.atan((eyeY - 0.5) / aspect / focal);

export interface HandPose {
  side: string;
  /** Midpoint of thumb and index tips, mm from the display centre. */
  at: Vec3;
  /** Gap between thumb and index tips in mm. */
  gap: number;
  /** Rotation of the hand about the line of sight, as the viewer sees it, in radians. */
  twist: number;
}

const PALM = 92, KNUCKLES = 60, EDGES: Vec3 = [93, 60, 90]; // wrist to middle knuckle; index to little knuckle; wrist, index, little knuckle triangle. Average adult.

export function handPose(h: Hand, cal: Calibration, camera: Vec3, aspect: number): HandPose | null {
  const p = h.points, g = (n: string): P2 | null => (p[n] ? [p[n][0], p[n][1]] : null);
  const t = g('thumbTip'), i = g('indexTip'), w = g('wrist'), im = g('indexMCP'), mm = g('middleMCP'), lm = g('littleMCP');
  if (!t || !i || !im) return null;
  const L = (a: P2, b: P2) => { const [p, q] = centred([a, b], cal, aspect); return dist(p, q, 1); };
  let s = Math.max(w && mm ? L(w, mm) / PALM : 0, lm ? L(im, lm) / KNUCKLES : 0), seen: P2[] = w && mm ? [w, mm] : [im, lm ?? im];
  // The wrist sits well below the camera, so the palm looks shorter than it is. Its three corners settle size and slant together, as for the face.
  if (w && lm) { const [A, B, C] = centred([w, im, lm], cal, aspect), k = triangleScale(EDGES, [dist(A, B, 1), dist(B, C, 1), dist(C, A, 1)]); if (Number.isFinite(k) && k > 0) { s = k; seen = [w, im, lm]; } }
  const range = 1 / s; if (!(range > 60 && range < 2500)) return null;
  // Range is measured to the palm. The fingertips are taken to be as far from the glass as the palm is.
  const mid = (v: P2[]): P2 => [v.reduce((n, q) => n + q[0], 0) / v.length, v.reduce((n, q) => n + q[1], 0) / v.length], palm = fromCamera(mid(seen), range, cal, camera, aspect), tip = mid([t, i]), one = fromCamera(tip, 1, cal, camera, aspect), reach = (palm[2] - camera[2]) / (one[2] - camera[2]);
  if (!(reach > 60 && reach < 2500)) return null;
  const from = lm ?? w!, a = Math.atan2(-(im[1] - from[1]) / aspect, -(im[0] - from[0]));
  return { side: h.side, at: fromCamera(tip, reach, cal, camera, aspect), gap: L(t, i) * reach, twist: a };
}
