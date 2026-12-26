import { HEAD, Tracker, type TrackOptions } from '../src/core/filter.ts';
import { defaults } from '../src/core/calibration.ts';
import { eyePosition, handPose } from '../src/core/pose.ts';
import { Gestures } from '../src/core/gestures.ts';
import { camera, faceAt, handAt, rng } from '../src/core/synthetic.ts';
import type { Vec3 } from '../src/geometry/math.ts';

/** One Euro filter (Casiez, Roussel and Vogel 2012), the usual choice in webcam projects. Here as a baseline. */
class OneEuro {
  x: number | null = null; dx = 0; t = 0; fc = 1;
  min: number; beta: number; dcut: number;
  constructor(min = 1, beta = 0.01, dcut = 2) { this.min = min; this.beta = beta; this.dcut = dcut; }
  push(v: number, t: number): number {
    if (this.x === null) { this.x = v; this.t = t; return v; }
    const dt = t - this.t;
    if (dt <= 0) return this.x;
    const a = (fc: number) => { const r = 2 * Math.PI * fc * dt; return r / (r + 1); };
    this.dx += a(this.dcut) * ((v - this.x) / dt - this.dx);
    this.fc = this.min + this.beta * Math.abs(this.dx);
    this.x += a(this.fc) * (v - this.x);
    this.t = t;
    return this.x;
  }
  reset() { this.x = null; this.dx = 0; }
}

/**
 * Tracking and gesture benchmark on synthetic viewers with known positions: full-perspective camera,
 * landmark noise, 30 frames a second and delayed delivery. No camera is used.
 */
const cal = defaults(), A = 16 / 9, rms = (a: number[]) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);

/** A viewer who holds still, then leans to a new place along a minimum-jerk path, and so on. */
export function viewer(seed: number, reach = 1) {
  const r = rng(seed), keys: { t: number; p: Vec3 }[] = [{ t: 0, p: [0, 20, 600] }];
  for (let t = 1.5; t < 30;) { const p: Vec3 = [(r() - 0.5) * 360 * reach, 20 + (r() - 0.5) * 120 * reach, 600 + (r() - 0.5) * 240 * reach], d = 0.5 + r() * 0.8; keys.push({ t, p: keys.at(-1)!.p }, { t: t + d, p }); t += d + 0.3 + r(); }
  return (t: number): { p: Vec3; moving: boolean } => {
    let i = keys.findIndex((k) => k.t > t); if (i <= 0) i = keys.length - 1;
    const a = keys[i - 1], b = keys[i], u = Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t || 1))), s = u ** 3 * (10 - 15 * u + 6 * u * u);
    return { p: [0, 1, 2].map((k) => a.p[k] + (b.p[k] - a.p[k]) * s) as Vec3, moving: a.p[0] !== b.p[0] };
  };
}
export function trackRun(mode: 'latest sample' | 'One Euro' | 'Holodeck', o: TrackOptions = HEAD, noise = 0.0007, delay = 0.055) {
  const still: number[] = [], move: number[] = [], depth: number[] = [], step: number[] = [];
  for (const seed of [1, 2, 3]) {
    const v = viewer(seed), r = rng(seed + 50), T = new Tracker(o), E = [0, 1, 2].map((k) => new OneEuro(k < 2 ? 1.8 : 0.8, k < 2 ? 0.1 : 0.035, 2)), q: { t: number; p: Vec3 }[] = [];
    let k = 0, cur: Vec3 | null = null, prev: Vec3 | null = null, quiet = 0;
    for (let f = 0; f < 30 * 120; f++) {
      const now = f / 120;
      while (k / 30 + delay <= now) { const t = k++ / 30, p = eyePosition(faceAt(v(t).p, cal, 0.1 * Math.sin(t), 0, r, noise), cal, camera, A); if (!p) continue; q.push({ t, p }); if (mode === 'Holodeck') T.push(p, t, now); else cur = mode === 'One Euro' ? p.map((x, i) => E[i].push(x, t)) as Vec3 : p; }
      const got = mode === 'Holodeck' ? T.at(now) : cur, tr = v(now);
      if (!got || now < 1) continue;
      quiet = tr.moving ? 0 : quiet + 1;
      const e = Math.hypot(got[0] - tr.p[0], got[1] - tr.p[1]);
      if (tr.moving) { move.push(e); depth.push(got[2] - tr.p[2]); }
      if (quiet > 36 && prev) { still.push(got[0] - tr.p[0], got[1] - tr.p[1]); step.push(Math.hypot(got[0] - prev[0], got[1] - prev[1])); }
      prev = got;
    }
  }
  const mean = still.filter((_, i) => i % 2 === 0).reduce((a, b) => a + b, 0) / (still.length / 2);
  return { rest: rms(still.filter((_, i) => i % 2 === 0).map((x) => x - mean)), motion: rms(move), depth: rms(depth), step: rms(step) };
}
export function gestureRun(trials = 300, noise = 0.0012, dropout = 0.04) {
  let ok = 0, falseGrab = 0, dropped = 0; const lat: number[] = [];
  for (let n = 0; n < trials; n++) {
    const G = new Gestures(), r = rng(n + 1), at: Vec3 = [(r() - 0.5) * 160, (r() - 0.5) * 80, 300 + r() * 150], close = 0.6 + r() * 0.4, open = close + 1 + r();
    const evs: { type: string; t: number }[] = [];
    for (let i = 0; i < 100; i++) {
      const t = i / 30, m = (a: number, b: number, t0: number) => a + (b - a) * Math.min(1, Math.max(0, (t - t0) / 0.15)), gap = t < open ? m(75, 9, close) : m(9, 75, open);
      const pose = r() < dropout ? null : handPose(handAt([at[0] + 60 * Math.max(0, Math.min(1, t - close)), at[1], at[2]], gap, 0.2 * Math.sin(t), cal, 'right', r, noise), cal, camera, A);
      for (const e of G.push(pose ? [pose] : [], t, t + 0.045)) if (e.type === 'grab' || e.type === 'release') evs.push({ type: e.type, t: t + 0.045 });
    }
    const g = evs.filter((e) => e.type === 'grab'), good = evs.length === 2 && g.length === 1 && g[0].t > close && evs[1].t > open;
    if (good) { ok++; lat.push(g[0].t - close - 0.15 * 0.77); } else if (g.some((e) => e.t < close) || g.length > 1) falseGrab++; else dropped++;
  }
  lat.sort((a, b) => a - b);
  return { trials, success: ok / trials, falseGrab, dropped, latencyMs: lat[lat.length >> 1] * 1000 };
}
if (import.meta.main) {
  const f = (x: number) => x.toFixed(2).padStart(9);
  console.log('Head tracking, 30 Hz camera, 55 ms delay, 0.45 px landmark noise at 640 px (mm)\n' + 'method'.padEnd(16) + ['rest rms', 'rest step', 'motion', 'depth'].map((s) => s.padStart(9)).join(' '));
  for (const m of ['latest sample', 'One Euro', 'Holodeck'] as const) { const r = trackRun(m); console.log(m.padEnd(16) + [r.rest, r.step, r.motion, r.depth].map(f).join(' ')); }
  for (const noise of [0.0012, 0.002]) { const g = gestureRun(300, noise); console.log(`Pinch, ${g.trials} trials, ${(noise * 640).toFixed(1)} px noise, 4% lost frames: ${(g.success * 100).toFixed(1)}% correct, ${g.falseGrab} false grabs, ${g.dropped} missed or dropped, ${g.latencyMs.toFixed(0)} ms to register`); }
}
