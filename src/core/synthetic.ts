import { qAxis, qMul, qRotate } from './mat4.ts';
import type { Calibration } from './calibration.ts';
import type { Face, Hand } from './pose.ts';
import { add, type Vec3 } from '../geometry/math.ts';

/** A synthetic camera for tests, the benchmark and the simulated viewer. It uses full perspective, so it does not share the solver's shortcut. */
export const camera: Vec3 = [0, 112, 0]; const home = camera;
export function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());

export function see(p: Vec3, cal: Calibration, aspect = 16 / 9, camera: Vec3 = home): [number, number] {
  const c = Math.cos(cal.tilt), s = Math.sin(cal.tilt), x = p[0] - camera[0], y = p[1] - camera[1], z = p[2] - camera[2], d = z * c + y * s, h = y * c - z * s;
  return [0.5 - x / d * cal.focal, 0.5 - h / d * cal.focal * aspect];
}
export function faceAt(eye: Vec3, cal: Calibration, yaw = 0, pitch = 0, r?: () => number, noise = 0, from: Vec3 = camera): Face {
  const q = qMul(qAxis([0, 1, 0], yaw), qAxis([1, 0, 0], pitch)), n = (p: [number, number]): [number, number] => (r ? [p[0] + gauss(r) * noise, p[1] + gauss(r) * noise * 16 / 9] : p);
  const at = (o: Vec3) => n(see(add(eye, qRotate(q, o)), cal, 16 / 9, from)), m = cal.ipd * cal.faceRatio;
  return { eyes: [at([cal.ipd / 2, 0, 0]), at([-cal.ipd / 2, 0, 0])], mouth: at([0, -m, 0]), confidence: 1 };
}
/** A flat, upright hand facing the camera, with its pinch point at `at`. */
export function handAt(at: Vec3, gap: number, twist: number, cal: Calibration, side = 'right', r?: () => number, noise = 0, from: Vec3 = camera): Hand {
  const m = side === 'right' ? 1 : -1, q = qAxis([0, 0, 1], twist);
  const pts: Record<string, Vec3> = { thumbTip: [-gap / 2, 0, 0], indexTip: [gap / 2, 0, 0], indexMCP: [18, -55, 0], middleMCP: [38, -52, 0], littleMCP: [78, -58, 0], wrist: [48, -143, 0] };
  const points: Hand['points'] = {};
  for (const [k, v] of Object.entries(pts)) { const o: Vec3 = [v[0] * (k.endsWith('Tip') ? 1 : m), v[1], v[2]], p = see(add(at, qRotate(q, o)), cal, 16 / 9, from); points[k] = [p[0] + (r ? gauss(r) * noise : 0), p[1] + (r ? gauss(r) * noise * 16 / 9 : 0), 0.9]; }
  return { side, confidence: 0.9, points };
}
