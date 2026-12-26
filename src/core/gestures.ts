import type { Vec3 } from '../geometry/math.ts';
import type { HandPose } from './pose.ts';
import { HAND, Tracker } from './filter.ts';

export interface Grip { side: string; at: Vec3; twist: number; pinched: boolean }
export type GestureEvent =
  | { type: 'grab'; side: string; at: Vec3 }
  | { type: 'drag'; side: string; at: Vec3; twist: number }
  | { type: 'release'; side: string; at: Vec3 }
  | { type: 'spread'; ratio: number; twist: number; phase: 'start' | 'move' | 'end' };

export const PINCH = { close: 28, open: 42, settle: 0.05, lost: 0.25 };

interface State { track: Tracker; pinched: boolean; since: number; want: boolean; seen: number; twist: number; twist0: number; at: Vec3 }
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Pinch, move, twist, pull and release from hand poses.
 * The gap is measured between the middles of the fingertips, so touching fingers read about 22 mm.
 * The pinch closes at 28 mm and opens at 42 mm, and each change must hold for 50 ms, so a noisy frame
 * can neither drop an object nor pick one up. A hand that leaves the picture lets go after 250 ms.
 */
export class Gestures {
  private hands = new Map<string, State>();
  private pair: { d: number; a: number } | null = null;

  push(poses: HandPose[], t: number, now: number): GestureEvent[] {
    const out: GestureEvent[] = [], two = this.both();
    const seen = new Set<string>();
    for (const p of poses.slice(0, 2)) {
      // Which hand is which comes from where it was. The tracker's left and right can swap from one frame to the next.
      let side = this.near(p.at, seen) ?? (p.side === 'unknown' || seen.has(p.side) ? this.nearest(p.at, seen) : p.side);
      if (seen.has(side)) side = side === 'left' ? 'right' : 'left';
      seen.add(side);
      let h = this.hands.get(side);
      if (!h) { h = { track: new Tracker(HAND), pinched: false, since: now, want: false, seen: now, twist: p.twist, twist0: p.twist, at: p.at }; this.hands.set(side, h); }
      h.track.push(p.at, t, now); h.seen = now;
      h.at = h.track.at(now) ?? p.at;
      h.twist = h.twist + 0.35 * wrap(p.twist - h.twist);
      const want = h.pinched ? p.gap < PINCH.open : p.gap < PINCH.close;
      if (want !== h.want) { h.want = want; h.since = now; }
      if (want !== h.pinched && now - h.since >= PINCH.settle) {
        h.pinched = want; h.twist0 = h.twist;
        if (!two) out.push({ type: want ? 'grab' : 'release', side, at: h.at });
      }
    }
    for (const [side, h] of this.hands) if (now - h.seen > PINCH.lost) {
      if (h.pinched && !two) out.push({ type: 'release', side, at: h.at });
      this.hands.delete(side);
    }
    return out.concat(this.moves(two, out));
  }

  private moves(was: boolean, sent: GestureEvent[]): GestureEvent[] {
    const out: GestureEvent[] = [], held = [...this.hands].filter(([, h]) => h.pinched);
    if (held.length === 2) {
      const [a, b] = held.map(([, h]) => h.at).sort((p, q) => p[0] - q[0]), d = Math.max(30, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])), ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      if (!this.pair) {
        // The hand that was already holding something hands over to the two-hand gesture.
        for (const [side, h] of held) if (!sent.some((e) => e.type === 'grab' && e.side === side)) out.push({ type: 'release', side, at: h.at });
        for (let i = sent.length - 1; i >= 0; i--) if (sent[i].type === 'grab') sent.splice(i, 1);
        this.pair = { d, a: ang };
        out.push({ type: 'spread', ratio: 1, twist: 0, phase: 'start' });
      } else out.push({ type: 'spread', ratio: d / this.pair.d, twist: wrap(ang - this.pair.a), phase: 'move' });
      return out;
    }
    if (was || this.pair) {
      this.pair = null;
      out.push({ type: 'spread', ratio: 1, twist: 0, phase: 'end' });
      for (const [side, h] of held) { h.twist0 = h.twist; out.push({ type: 'grab', side, at: h.at }); }
      return out;
    }
    for (const [side, h] of held) if (!sent.some((e) => e.type === 'grab' && e.side === side)) out.push({ type: 'drag', side, at: h.at, twist: wrap(h.twist - h.twist0) });
    return out;
  }
  private both() { return this.pair !== null; }
  private near(at: Vec3, taken: Set<string>): string | null { let best = 110, who: string | null = null; for (const [k, h] of this.hands) { const d = Math.hypot(h.at[0] - at[0], h.at[1] - at[1], (h.at[2] - at[2]) * 0.4); if (!taken.has(k) && d < best) { best = d; who = k; } } return who; }
  private nearest(at: Vec3, taken: Set<string>): string {
    let best = 'right', d = Infinity;
    for (const [side, h] of this.hands) { const e = Math.hypot(h.at[0] - at[0], h.at[1] - at[1]); if (!taken.has(side) && e < d) { d = e; best = side; } }
    return taken.has(best) ? (best === 'left' ? 'right' : 'left') : best;
  }
  grips(now: number): Grip[] { return [...this.hands].map(([side, h]) => ({ side, at: h.track.at(now) ?? h.at, twist: h.twist - h.twist0, pinched: h.pinched })); }
}
