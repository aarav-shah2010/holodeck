import type { Material } from '../geometry/types.ts';
import { norm, sub, type Vec3 } from '../geometry/math.ts';
import { compose, qAxis } from '../core/mat4.ts';
import { CATALOGUE, KINDS, type Piece } from './furniture.ts';
import { beyond, box, ease, fixed, hex, join, linear, mat, settle, smooth, softBox } from './kit.ts';
import { sunAngles, sunlight, sunVector } from './sun.ts';
import { param, type Fact, type Hold, type Item, type Lighting, type Size, type World } from './types.ts';

/** The room in real millimetres. x across, z into the picture (negative), y up. The glass cuts through its front. */
export const ROOM = { w: 4600, h: 2600, d: 3900, sill: 300, head: 2250, wall: 220 };
const LEFT = [{ z0: -3300, z1: -2050 }, { z0: -1750, z1: -500 }]; // window openings in the left wall
export interface Placed { id: number; piece: Piece; x: number; z: number; turn: number; color?: string }
type Side = 'left' | 'right' | 'back' | 'front' | 'middle';

const extent = (p: { piece: Piece; turn: number }) => { const c = Math.abs(Math.cos(p.turn)), s = Math.abs(Math.sin(p.turn)); return { w: p.piece.w * c + p.piece.d * s, d: p.piece.w * s + p.piece.d * c }; };
const axes = (t: number) => [[Math.cos(t), -Math.sin(t)], [Math.sin(t), Math.cos(t)]];
/** Overlap of two turned footprints by separating axes, in mm. Zero or less means they are clear. */
export function overlap(a: Placed, b: Placed): number {
  if (a.piece.flat || b.piece.flat || a.piece.hangs !== b.piece.hangs) return 0;
  let least = Infinity;
  for (const [x, z] of [...axes(a.turn), ...axes(b.turn)]) {
    const r = (p: Placed) => { const [u, v] = axes(p.turn); return Math.abs(u[0] * x + u[1] * z) * p.piece.w / 2 + Math.abs(v[0] * x + v[1] * z) * p.piece.d / 2; };
    least = Math.min(least, r(a) + r(b) - Math.abs((b.x - a.x) * x + (b.z - a.z) * z));
  }
  return least;
}

export class RoomWorld implements World {
  id = 'room'; title = 'Living room'; hint = 'A furnished room with a real sun. Move things and see if they fit.'; examples = ['Show me the evening light', 'Put the armchair by the window', 'Add a plant in the corner', 'Make it life size'];
  items: Item[] = []; box: World['box']; light: Lighting; accent: Vec3 = linear([0.95, 0.45, 0.2]); ink = 'light' as const; running = false; clip: World['clip'] = [0, 0, 1, 1e6]; inspected: number | null = null;
  params = [
    param('time', 'Time of day', 5, 23, 15.6, (v) => `${String(Math.floor(v + 1e-6)).padStart(2, '0')}:${String(Math.floor((v % 1) * 60)).padStart(2, '0')}`, ['time', 'time of day', 'hour', 'sun', 'daylight'], 0.1, 0.45),
    param('scale', 'Size', 0, 1, 0, (v) => (v < 0.01 ? 'Model' : v > 0.99 ? 'Life size' : 'Between'), ['size', 'scale'], 1, 0.55), param('day', 'Season', 1, 365, 105, (v) => new Date(Date.UTC(2025, 0, Math.round(v))).toLocaleDateString('en', { month: 'long', day: 'numeric', timeZone: 'UTC' }), ['season', 'date', 'day of year', 'month'], 1),
  ];
  placed: Placed[] = []; lampsOn = true; latitude = 48; facing = 0;
  private goal = new Map(this.params.map((p) => [p.key, p.value])); private pos = new Map<number, { x: number; z: number; t: number; y: number }>(); private next = 0; private size: Size = { w: 326, h: 200 }; private cache = new Map<string, Piece>(); private glow = 1; private wallColor = 'd9d3c6'; private base: Item[] = []; private s = 1 / 14;

  constructor() {
    this.box = { lo: [0, 0, 0], hi: [0, 0, 0], walls: [] }; this.light = { sun: [0, 1, 0], sunColor: [0, 0, 0], soft: 1, exposure: 1, panels: [], lamps: [] };
    const put = (k: string, x: number, z: number, turn = 0) => this.placed.push({ id: this.next++, piece: this.piece(k), x, z, turn });
    put('rug', -150, -1750); put('sofa', -150, -3380); put('coffee table', -200, -1950); put('armchair', 1330, -1700, -Math.PI / 2 + 0.25); put('bookshelf', 1830, -3720); put('floor lamp', -1560, -3560); put('plant', -1880, -520); put('pendant', -200, -1950);
    this.resize(this.size);
  }
  private piece(kind: string, color?: string): Piece { const k = kind + (color ?? ''); let p = this.cache.get(k); if (!p) { p = CATALOGUE[kind](color ? { ...CATALOGUE[kind]().material, color: hex(color) } : undefined); this.cache.set(k, p); } return p; }
  set(k: string, v: number) { this.goal.set(k, v); }

  resize(s: Size) { this.size = s; this.build(); }
  /** Rebuilds the shell. Its front edge is a section through floor, walls and ceiling, as in an architect's model. */
  private build() {
    const { w, h, d, sill, head, wall: t } = ROOM, pad = 900, W = w / 2, plaster = mat(this.wallColor, 0.9, 3), white = mat('eeebe4', 0.9, 3), cutm = mat('4a443f', 0.95, 3), frame = mat('f1eee6', 0.4), floor = mat('b48a5f', 0.5, 1), out = W + t;
    const wallL: [any, Material][] = [], b = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, m = plaster) => { wallL.push([box(x0, x1, y0, y1, z0, z1), m]); };
    b(-out, -W, 0, sill, -d, -2); b(-out, -W, head, h, -d, -2); let z = -d; for (const q of LEFT) { b(-out, -W, sill, head, z, q.z0); z = q.z1; } b(-out, -W, sill, head, z, -2);
    const joinery: [any, Material][] = [];
    for (const q of LEFT) { const g = (y0: number, y1: number, z0: number, z1: number) => joinery.push([box(-out + 60, -out + 110, y0, y1, z0, z1), frame]), m = (q.z0 + q.z1) / 2; g(sill, sill + 55, q.z0, q.z1); g(head - 55, head, q.z0, q.z1); g(sill, head, q.z0, q.z0 + 55); g(sill, head, q.z1 - 55, q.z1); g(sill, head, m - 24, m + 24); joinery.push([softBox(150, 28, q.z1 - q.z0 + 60, 6, [-W + 20, sill - 12, m]), frame]); }
    const skirt: [any, Material][] = [[softBox(w, 90, 16, 4, [0, 45, -d + 8]), frame], [softBox(16, 90, d - 6, 4, [W - 8, 45, -d / 2]), frame], [softBox(16, 90, d - 6, 4, [-W + 8, 45, -d / 2]), frame]];
    const art: [any, Material][] = [[softBox(920, 660, 26, 5, [-150, 1590, -d + 14]), mat('2b2a28', 0.4)], [box(-585, 285, 1285, 1895, -d + 27, -d + 29), mat('efe7d6', 0.8)], [box(-420, -120, 1400, 1700, -d + 29, -d + 30), mat('c8553d', 0.8)], [box(-190, 150, 1480, 1800, -d + 30, -d + 31), mat('2f4858', 0.8)], [box(-330, 40, 1350, 1430, -d + 31, -d + 32), mat('d9a441', 0.8)]];
    this.base = [
      fixed(-100, 'Floor', box(-W - t, W + t, -30, 0, -d - t, -2), floor), fixed(-101, 'Back wall', box(-W - t, W + t, 0, h, -d - t, -d), plaster), fixed(-102, 'Left wall', join(...wallL), plaster), fixed(-103, 'Right wall', box(W, W + t, 0, h, -d, -2), plaster), fixed(-104, 'Ceiling', box(-W - t, W + t, h, h + 30, -d - t, -2), white),
      fixed(-105, 'Window frames', join(...joinery), frame), fixed(-106, 'Skirting', join(...skirt), frame), fixed(-107, 'Picture', join(...art), frame),
      // The cut faces, flush with the glass
      fixed(-110, 'Section', join([box(-out - pad, out + pad, -pad, 0, -2, 0), cutm], [box(-out - pad, out + pad, h, h + pad, -2, 0), cutm], [box(-out - pad, -W, 0, h, -2, 0), cutm], [box(W, out + pad, 0, h, -2, 0), cutm]), cutm, { shadow: false }),
      fixed(-111, 'Sky', box(-out - 900, -out - 890, -200, h + 400, -d - 6000, 700), { ...mat('cfe2f2', 1), glow: 0.35 }, { shadow: false }),
    ];
    this.rebuild();
  }
  private rebuild() {
    this.items = [...this.placed.map((p): Item => ({ id: p.id, name: this.label(p), mesh: p.piece.mesh, material: p.piece.material, m: new Float32Array(16), pick: true, also: [p.piece.kind, ...p.piece.also], about: `${p.piece.name}, ${Math.round(p.piece.w / 10)} by ${Math.round(p.piece.d / 10)} cm, ${Math.round(p.piece.h / 10)} cm high.` })), ...this.base];
  }
  private label(p: Placed) { const same = this.placed.filter((q) => q.piece.kind === p.piece.kind); return same.length > 1 ? `${p.piece.name} ${same.indexOf(p) + 1}` : p.piece.name; }

  update(dt: number) {
    settle(this.params, this.goal, dt); const v = (k: string) => this.params.find((p) => p.key === k)!.value, { w, h, d } = ROOM, z = smooth(v('scale'));
    // Model: the room's width fills the glass. Life size: one to one, with the glass at seated eye height.
    const model = Math.min(this.size.w / (w + 60), this.size.h / (h + 50)), s = this.s = Math.exp(Math.log(model) * (1 - z)), eye = 1080, ox = 0, oy = (1 - z) * (-h / 2 * s) - z * eye, oz = 0;
    const M = (x: number, y: number, zz: number, q = qAxis([0, 1, 0], 0), k = 1) => compose([x * s + ox, y * s + oy, zz * s + oz], q, s * k);
    for (const b of this.base) b.m.set(M(0, 0, 0));
    this.box.lo = [-w / 2 * s + ox, oy, -d * s]; this.box.hi = [w / 2 * s + ox, h * s + oy, 0];
    const wall = linear(hex(this.wallColor)); this.box.walls = [wall.map((c) => c * 0.62) as Vec3, wall, linear(hex('a47f58')), linear(hex('eeebe4')), wall, null];
    for (const p of this.placed) {
      const it = this.items.find((i) => i.id === p.id)!, g = this.pos.get(p.id) ?? { x: p.x, z: p.z, t: p.turn, y: 0 }; this.pos.set(p.id, g);
      g.x = ease(g.x, p.x, 0.09, dt); g.z = ease(g.z, p.z, 0.09, dt); g.t = ease(g.t, g.t + Math.atan2(Math.sin(p.turn - g.t), Math.cos(p.turn - g.t)), 0.09, dt); g.y = ease(g.y, this.held === p.id ? 40 : 0, 0.08, dt);
      it.m.set(M(g.x, (p.piece.hangs ? h - p.piece.h : 0) + g.y, g.z, qAxis([0, 1, 0], g.t))); it.on = p.piece.lamp ? this.glow : 0;
    }
    const a = sunAngles(this.latitude, v('day'), v('time')), dir = sunVector(a, this.facing), day = Math.max(0, Math.min(1, (a.elevation + 6) / 14)), sc = sunlight(a.elevation), k = 21; this.angles = a;
    this.glow = ease(this.glow, this.lampsOn && day < 0.95 ? 1 : 0, 0.25, dt);
    const night = 1 - day, sky: Vec3 = [0.5 + 4.6 * day * (a.elevation < 10 ? 0.8 : 1) - 0.42 * night, 0.55 + 5.6 * day - 0.46 * night, 0.8 + 7 * day - 0.62 * night], P = (x: number, y: number, zz: number): Vec3 => [x * s + ox, y * s + oy, zz * s];
    const panels = LEFT.map((q) => ({ centre: P(-w / 2 + 4, (ROOM.sill + ROOM.head) / 2, (q.z0 + q.z1) / 2), u: [0, (ROOM.head - ROOM.sill) / 2 * s, 0] as Vec3, v: [0, 0, (q.z1 - q.z0) / 2 * s] as Vec3, color: sky }));
    const lamps = this.placed.filter((p) => p.piece.lamp).slice(0, 4).map((p) => { const g = this.pos.get(p.id)!, l = p.piece.lamp!; return { at: P(g.x + l[0], l[1] + (p.piece.hangs ? h - p.piece.h : 0), g.z + l[2]), size: 90 * s, color: [3.1e6, 2.1e6, 1.15e6].map((c) => c * this.glow * s * s * (0.35 + 0.65 * night)) as Vec3 }; });
    const up = a.elevation > -0.5 ? dir : norm([-1, 0.7, 0.2]);
    this.light = { sun: up, sunColor: sc.map((c) => c * k) as Vec3, soft: 0.05, exposure: 0.42 + 0.75 * night, panels: [...panels, beyond(this.size, 0.25 + 0.75 * day)], lamps, beyond: [0.35 * day + 0.04, 0.35 * day + 0.04, 0.36 * day + 0.05] };
    const skyItem = this.base[this.base.length - 1]; skyItem.tint = [...([0.02 + 0.55 * day, 0.03 + 0.68 * day, 0.07 + 0.82 * day] as Vec3), 1];
  }
  private angles = { elevation: 0, azimuth: 0 }; private held: number | null = null;

  /** Everything wrong with a placement, worst first. */
  problems(p: Placed): string | null {
    const e = extent(p); if (Math.abs(p.x) + e.w / 2 > ROOM.w / 2 + 1 || p.z - e.d / 2 < -ROOM.d - 1 || p.z + e.d / 2 > 1) return `The ${p.piece.name.toLowerCase()} would go through a wall.`;
    const hit = this.placed.find((q) => q.id !== p.id && overlap(p, q) > 2); return hit ? `The ${p.piece.name.toLowerCase()} would overlap the ${this.label(hit).toLowerCase()}.` : null;
  }
  private inside(p: Placed): Placed { const e = extent(p), c = (x: number, a: number, b: number) => (a > b ? (a + b) / 2 : Math.min(b, Math.max(a, x))); return { ...p, x: c(p.x, -ROOM.w / 2 + e.w / 2, ROOM.w / 2 - e.w / 2), z: c(p.z, -ROOM.d + e.d / 2, -e.d / 2) }; }
  /** The nearest free spot to where something was asked to go, searching outwards in rings. */
  settle(p: Placed, reach = 1500): Placed | null {
    for (let r = 0; r <= reach; r += 60) for (let k = 0, n = Math.max(1, Math.round(r / 25)); k < n; k++) { const a = k / n * Math.PI * 2, q = this.inside({ ...p, x: p.x + r * Math.cos(a), z: p.z + r * Math.sin(a) }); if (!this.problems(q)) return q; }
    return null;
  }
  private target(p: Placed, side: string, near?: Placed): Placed {
    const back = Math.PI / 2, q = { ...p }; const face = (t: number) => { q.turn = t; };
    if (near) {
      const a = extent(near), b = extent(p), gap = 90, dx = (a.w + b.w) / 2 + gap, dz = (a.d + b.d) / 2 + gap;
      if (side === 'left') { q.x = near.x - dx; q.z = near.z; } else if (side === 'right') { q.x = near.x + dx; q.z = near.z; } else if (side === 'behind') { q.z = near.z - dz; q.x = near.x; } else if (side === 'front') { q.z = near.z + dz + 250; q.x = near.x; } else { const l = near.x > 0 ? -1 : 1; q.x = near.x + l * dx; q.z = near.z; }
      return q;
    }
    if (side === 'window' || side === 'left') { face(back); q.x = -ROOM.w / 2; q.z = Math.abs(p.z + 1125) < Math.abs(p.z + 2675) ? -1125 : -2675; } else if (side === 'right') { face(-back); q.x = ROOM.w / 2; q.z = -ROOM.d / 2; } else if (side === 'back') { face(0); q.z = -ROOM.d; q.x = 0; } else if (side === 'front') { q.z = 0; } else if (side === 'corner') { q.x = ROOM.w / 2; q.z = -200; } else if (side === 'middle') { q.x = 0; q.z = -ROOM.d / 2; }
    return q;
  }
  act(o: { op: string; [k: string]: unknown }): string | null {
    const get = (id: unknown) => this.placed.find((p) => p.id === id);
    if (o.op === 'place') {
      const p = get(o.part); if (!p) return 'Say which piece of furniture to move.';
      const n = o.near === undefined ? undefined : get(o.near), q = this.settle(this.target(p, String(o.where ?? 'beside'), n), 1700); if (!q) return `There is no room for the ${p.piece.name.toLowerCase()} there.`;
      Object.assign(p, q); return null;
    }
    if (o.op === 'add') {
      if (!KINDS.includes(String(o.kind))) return `I can add: ${KINDS.join(', ')}.`; if (this.placed.length >= 24) return 'The room already holds 24 things. Remove something first.';
      const p: Placed = { id: this.next, piece: this.piece(String(o.kind)), x: 0, z: -ROOM.d / 2, turn: 0 }, n = o.near === undefined ? undefined : get(o.near), q = this.settle(this.target(p, String(o.where ?? (n ? 'beside' : 'middle')), n), 4000);
      if (!q) return `There is no free space for a ${p.piece.name.toLowerCase()}.`; this.next++; this.placed.push(q); this.rebuild(); this.added = q.id; return null;
    }
    if (o.op === 'remove') { const ids = o.parts as number[]; if (!ids.every(get)) return 'Say which piece of furniture to remove.'; this.placed = this.placed.filter((p) => !ids.includes(p.id)); this.rebuild(); return null; }
    if (o.op === 'paint') {
      const c = String(o.color); if (o.part === 'walls') { this.wallColor = c; this.build(); return null; }
      const p = get(o.part); if (!p) return 'Say what to paint.'; if (CATALOGUE[p.piece.kind].length === 0 && !/sofa|armchair|table|chair|pendant|rug|sideboard|desk/.test(p.piece.kind)) return `The ${p.piece.name.toLowerCase()} comes in one finish only.`; p.color = c; p.piece = this.piece(p.piece.kind, c); this.rebuild(); return null;
    }
    if (o.op === 'lamps') { this.lampsOn = !!o.on; if (o.on && (this.goal.get('time') ?? 0) > 8 && this.angles.elevation > 7) return 'The lamps are on, but they stay dim until it gets dark. Try the evening.'; return null; }
    return 'The living room cannot do that.';
  }
  added: number | null = null;

  hold(id: number, at: Vec3): Hold | null {
    const p = this.placed.find((q) => q.id === id); if (!p) return null; const x0 = p.x, z0 = p.z, t0 = p.turn; this.held = id;
    return {
      // Slides along whatever it meets instead of passing through.
      move: (q, turn) => {
        const dx = (q[0] - at[0]) / this.s, dz = (q[2] - at[2]) / this.s + (q[1] - at[1]) / this.s * 0.9 * -1, t = t0 + Math.round(turn / (Math.PI / 12)) * Math.PI / 12, full = this.inside({ ...p, x: x0 + dx, z: z0 + dz, turn: t });
        const tries = [full, this.inside({ ...full, x: p.x }), this.inside({ ...full, z: p.z }), this.inside({ ...p, turn: t })], ok = tries.find((c) => !this.problems(c)); if (ok) { p.x = ok.x; p.z = ok.z; p.turn = ok.turn; }
      }, end: () => { this.held = null; },
    };
  }
  /** Clear floor in front of each piece and the widest gap a person can walk through, in mm. */
  walkway(): { gap: number; between: string } {
    let gap = Infinity, between = ''; const S = this.placed.filter((p) => !p.piece.flat && !p.piece.hangs && !/coffee table|lamp/.test(p.piece.kind));
    for (const p of S) for (const q of S) { if (q.id <= p.id) continue; const g = -overlap(p, q); if (g > 120 && g < gap) { gap = g; between = `${this.label(p).toLowerCase()} and ${this.label(q).toLowerCase()}`; } }
    return { gap, between };
  }
  facts(): Fact[] {
    const g = this.walkway(), a = this.angles;
    return [{ label: 'Shown at', value: this.s > 0.98 ? 'life size' : `1 to ${(1 / this.s).toFixed(0)}`, from: 'computed' }, { label: 'Sun', value: a.elevation > 0 ? `${Math.round(a.elevation)}° above the horizon` : 'below the horizon', from: 'computed' }, { label: 'Room', value: `${ROOM.w / 1000} by ${ROOM.d / 1000} m`, from: 'design' }, ...(Number.isFinite(g.gap) ? [{ label: 'Narrowest way through', value: `${Math.round(g.gap / 10)} cm, between ${g.between}`, from: 'computed' as const }] : [])];
  }
  inspect(id: number | null) { this.inspected = id; }
  turn(_a: 'x' | 'y' | 'z', deg: number, id = this.inspected) { const p = this.placed.find((q) => q.id === id); if (p) { const q = this.settle({ ...p, turn: p.turn + deg * Math.PI / 180 }, 400); if (q) Object.assign(p, q); } }
  spread(phase: 'start' | 'move' | 'end', ratio: number) { if (phase === 'move' && ratio > 1.5) this.goal.set('scale', 1); if (phase === 'move' && ratio < 0.65) this.goal.set('scale', 0); }
  restore(ids?: number[]) { if (!ids) { this.inspected = null; this.goal.set('scale', 0); } }
  snapshot() { return { goal: [...this.goal], placed: this.placed.map((p) => ({ ...p })), lampsOn: this.lampsOn, wall: this.wallColor, next: this.next }; }
  revert(s: any) { this.goal = new Map(s.goal); this.placed = s.placed.map((p: Placed) => ({ ...p })); this.lampsOn = s.lampsOn; this.next = s.next; this.wallColor = s.wall; this.build(); }
}
export { sub };
export type { Side };
