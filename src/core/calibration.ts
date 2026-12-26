import type { Vec3 } from '../geometry/math.ts';

/** Everything that ties camera pixels, the viewer and the physical display together. */
export interface Calibration {
  /** Physical size of one CSS pixel. */
  mmPerPx: number;
  /** Camera focal length as a fraction of image width. */
  focal: number;
  /** Camera position relative to the display centre. `null` means just above the top edge. */
  camera: Vec3 | null;
  /** Upward tilt of the camera relative to the display's normal, in radians. */
  tilt: number;
  /** Distance between the viewer's pupils. */
  ipd: number;
  /** Eye line to mouth, as a multiple of ipd. Learned while the viewer faces the screen. */
  faceRatio: number;
  measured: { display: boolean; distance: boolean; tilt: boolean };
}

export const CARD_MM = 85.6; // ISO/IEC 7810 ID-1, the size of every bank card
export const PAPER_MM = { a4: 297, letter: 279.4 };

export function defaults(dpr = 2): Calibration {
  // Typical MacBook panel at default scaling, or a 96 dpi desktop display.
  return { mmPerPx: dpr >= 1.75 ? 0.195 : 0.2646, focal: 0.78, camera: null, tilt: 0, ipd: 63, faceRatio: 1.02, measured: { display: false, distance: false, tilt: false } };
}

const inRange = (v: unknown, a: number, b: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= a && v <= b;

/** Reads stored settings, falling back field by field so that a damaged entry can never break the projection. */
export function restore(json: string | null, dpr = 2): Calibration {
  const d = defaults(dpr);
  let s: any;
  try { s = JSON.parse(json ?? ''); } catch { return d; }
  if (!s || typeof s !== 'object') return d;
  const m = s.measured ?? {}, cam = Array.isArray(s.camera) && s.camera.length === 3 && s.camera.every((v: unknown) => inRange(v, -2000, 2000)) ? s.camera : null;
  return {
    mmPerPx: inRange(s.mmPerPx, 0.05, 1) ? s.mmPerPx : d.mmPerPx, focal: inRange(s.focal, 0.3, 3) ? s.focal : d.focal, camera: cam,
    tilt: inRange(s.tilt, -0.8, 0.8) ? s.tilt : 0, ipd: inRange(s.ipd, 45, 80) ? s.ipd : d.ipd, faceRatio: inRange(s.faceRatio, 0.6, 1.6) ? s.faceRatio : d.faceRatio,
    measured: { display: !!m.display, distance: !!m.distance, tilt: !!m.tilt },
  };
}

export const cameraAt = (c: Calibration, displayHeightPx: number): Vec3 => c.camera ?? [0, displayHeightPx * c.mmPerPx / 2 + 6, 0];

/** The window's place on the display: its centre relative to the display centre, and its size, in mm. */
export function windowOnDisplay(c: Calibration, r: { x: number; y: number; w: number; h: number }, display: { w: number; h: number }) {
  return { cx: (r.x + r.w / 2 - display.w / 2) * c.mmPerPx, cy: (display.h / 2 - r.y - r.h / 2) * c.mmPerPx, w: r.w * c.mmPerPx, h: r.h * c.mmPerPx };
}
