import type { Vec3 } from '../geometry/math.ts';
const R = Math.PI / 180;
/**
 * Sun position by the Spencer/NOAA approximation, good to about a quarter of a degree.
 * `hour` is solar time. Azimuth runs clockwise from north.
 */
export function sunAngles(latitude: number, dayOfYear: number, hour: number): { elevation: number; azimuth: number } {
  const g = 2 * Math.PI / 365 * (dayOfYear - 1 + (hour - 12) / 24), dec = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const h = (hour - 12) * 15 * R, la = latitude * R, sinE = Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(h), e = Math.asin(Math.min(1, Math.max(-1, sinE)));
  const az = Math.atan2(Math.sin(h), Math.cos(h) * Math.sin(la) - Math.tan(dec) * Math.cos(la)) + Math.PI;
  return { elevation: e / R, azimuth: ((az / R) % 360 + 360) % 360 };
}
/** Unit vector towards the sun in a room whose viewer looks towards compass bearing `facing`. */
export function sunVector(a: { elevation: number; azimuth: number }, facing: number): Vec3 {
  const d = (a.azimuth - facing) * R, c = Math.cos(a.elevation * R);
  return [Math.sin(d) * c, Math.sin(a.elevation * R), -Math.cos(d) * c];
}
/** Colour and strength of direct sun, reddened by the length of its path through the air. */
export function sunlight(elevation: number): Vec3 {
  if (elevation <= -0.5) return [0, 0, 0];
  const e = Math.max(0.3, elevation), mass = 1 / (Math.sin(e * R) + 0.50572 * (e + 6.07995) ** -1.6364), fade = Math.min(1, (elevation + 0.5) / 2.5);
  return [0.1, 0.19, 0.38].map((k) => Math.exp(-k * mass) * fade) as Vec3;
}
