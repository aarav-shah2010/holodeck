import type { Vec3 } from '../geometry/math.ts';

export interface TrackOptions {
  /** Expected sample noise, mm: across the view and in depth. */
  noise: number; noiseDepth: number;
  /** How hard the target can change speed, mm/s^2: at rest, and added per mm/s of motion. */
  calm: number; lively: number;
  /** Longest extrapolation past the last sample, s, and fade time for corrections, s. */
  maxLead: number; blend: number;
}
export const HEAD: TrackOptions = { noise: 1.2, noiseDepth: 4, calm: 30, lively: 6, maxLead: 0.12, blend: 0.03 };
export const HAND: TrackOptions = { noise: 1.5, noiseDepth: 9, calm: 150, lively: 14, maxLead: 0.07, blend: 0.03 };

/** Constant-velocity Kalman filter for one axis. Process noise grows with speed: steady at rest, quick in motion. */
class Axis {
  x = 0; v = 0; private a = 1; private b = 0; private c = 1; private r: number;
  constructor(noise: number) { this.r = noise * noise; }
  start(x: number) { this.x = x; this.v = 0; this.a = this.r; this.b = 0; this.c = 1e4; }
  step(z: number, dt: number, accel: number) {
    const q = accel * accel * dt, x = this.x + this.v * dt;
    const a = this.a + 2 * dt * this.b + dt * dt * this.c + q * dt * dt * dt / 3, b = this.b + dt * this.c + q * dt * dt / 2, c = this.c + q * dt;
    const k = a / (a + this.r), l = b / (a + this.r), e = z - x;
    this.x = x + k * e; this.v += l * e; this.a = (1 - k) * a; this.b = (1 - k) * b; this.c = c - l * b;
  }
}

/**
 * Turns late, noisy samples at camera rate into a position for any display time.
 * Each axis has its own Kalman filter, extrapolated by its velocity to cover camera, processing and display delay.
 * When a new sample disagrees with the running prediction, the difference fades out instead of jumping.
 */
export class Tracker {
  private f: Axis[]; private o: TrackOptions; private live = false;
  private off: Vec3 = [0, 0, 0]; private offT = 0; private rejects = 0;
  last = -Infinity;
  constructor(o: TrackOptions = HEAD) { this.o = o; this.f = [0, 1, 2].map((k) => new Axis(k < 2 ? o.noise : o.noiseDepth)); }

  /** `t` is when the camera saw the frame, `now` when the result arrived. */
  push(p: Vec3, t: number, now: number): void {
    if (t <= this.last || !p.every(Number.isFinite)) return;
    const dt = t - this.last, fresh = dt > 0.6, x = this.f.map((f) => f.x);
    // A single frame implying more than 4 m/s is a detection error. Two in a row are real.
    if (!fresh && Math.hypot(p[0] - x[0], p[1] - x[1], p[2] - x[2]) > 60 + 4000 * dt && this.rejects++ < 2) return;
    this.rejects = 0;
    const before = this.at(now);
    if (fresh) { this.f.forEach((f, k) => f.start(p[k])); this.live = true; } else {
      const accel = this.o.calm + this.o.lively * Math.max(Math.hypot(...this.f.map((f) => f.v)), Math.hypot(p[0] - x[0], p[1] - x[1]) / dt * 0.3);
      this.f.forEach((f, k) => f.step(p[k], dt, accel));
    }
    this.last = t;
    if (before && !fresh) { const after = this.raw(now); this.off = [before[0] - after[0], before[1] - after[1], before[2] - after[2]]; this.offT = now; } else this.off = [0, 0, 0];
  }
  private raw(t: number): Vec3 {
    const lead = Math.min(this.o.maxLead, Math.max(0, t - this.last));
    return this.f.map((f) => f.x + f.v * lead) as Vec3;
  }
  at(t: number): Vec3 | null {
    if (!this.live) return null;
    const p = this.raw(t), k = Math.exp(-Math.max(0, t - this.offT) / this.o.blend);
    return [p[0] + this.off[0] * k, p[1] + this.off[1] * k, p[2] + this.off[2] * k];
  }
  reset() { this.live = false; this.last = -Infinity; this.off = [0, 0, 0]; }
}
