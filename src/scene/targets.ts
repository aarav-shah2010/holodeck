import { cylinder, tube } from '../geometry/cad.ts';
import { add, norm, sub, type Vec3 } from '../geometry/math.ts';
import { compose, qIdentity } from '../core/mat4.ts';
import { beyond, ease, ease3, fixed, join, linear, mat, settle, shell, smooth, softBox, upright } from './kit.ts';
import { param, type Fact, type Hold, type Item, type Lighting, type Size, type World } from './types.ts';

// Across and up as fractions of the window, depth as a fraction of the room. Positive depth stands in front of the glass.
const SPOTS: [number, number, number, number][] = [[-0.3, 0.2, -0.78, 1], [0.32, 0.26, -0.6, 1], [0.02, -0.06, -0.42, 1.1], [-0.33, -0.22, -0.3, 0.9], [0.3, -0.18, -0.16, 0.9], [-0.08, 0.17, 0.12, 0.72], [0.13, -0.14, 0.26, 0.62]];

/** Floating targets at many depths, after the demonstration that made head tracking famous in 2007. The plainest test of the window. */
export class TargetsWorld implements World {
  id = 'targets'; title = 'Targets'; hint = 'Two of these stand in front of the glass. Move your head to see which.'; examples = ['Pull them out further', 'Push them back', 'Put them back'];
  items: Item[] = []; box: World['box'] = { lo: [0, 0, 0], hi: [0, 0, 0], walls: [] }; light!: Lighting; accent: Vec3 = linear([1, 0.8, 0.2]); ink = 'light' as const; running = false; clip: World['clip'] = [0, 0, 1, 1e6]; inspected: number | null = null;
  params = [param('reach', 'Depth', 0, 1.5, 1, (v) => `${Math.round(v * 100)}%`, ['depth', 'reach', 'out', 'distance'], 0.05, 0.3)];
  private goal = new Map([['reach', 1]]); private size: Size = { w: 326, h: 200 }; private off = SPOTS.map(() => ({ at: [0, 0, 0] as Vec3, to: [0, 0, 0] as Vec3 })); private near = 0; private last = 0;
  constructor() { this.resize(this.size); }
  set(k: string, v: number) { this.goal.set(k, v); }
  resize(s: Size) {
    this.size = s; const D = Math.max(300, s.w * 1.1), lo: Vec3 = [-s.w / 2, -s.h / 2, -D], hi: Vec3 = [s.w / 2, s.h / 2, 0], wall = mat('33424f', 0.7, 4), panel = { centre: [0, hi[1] - 1.5, -D * 0.35] as Vec3, u: [s.w * 0.4, 0, 0] as Vec3, v: [0, 0, D * 0.12] as Vec3, color: [8, 8, 8] as Vec3 };
    this.box = { lo, hi, walls: [0, 1, 2, 3, 4].map(() => linear(wall.color)).concat([]) as any }; this.box.walls.push(null);
    this.light = { sun: norm([-0.3, 1, 0.55]), sunColor: [3.4, 3.3, 3.1], soft: 0.4, exposure: 0.95, panels: [panel, beyond(s)], lamps: [] };
    const r = s.h * 0.095, red = mat('d8322c', 0.45), white = mat('f4f2ec', 0.45), rod = mat('b9c0c5', 0.3, 0, 1);
    const disc = join([tube(r * 0.8, r, -2.6, 0, 72, 0.5), red], [tube(r * 0.6, r * 0.8, -2.6, 0.3, 72), white], [tube(r * 0.4, r * 0.6, -2.6, 0.6, 72), red], [tube(r * 0.2, r * 0.4, -2.6, 0.9, 72), white], [cylinder(r * 0.2, -2.6, 1.2, 48), red]);
    this.items = [...SPOTS.map((_, i): Item => ({ id: i, name: `Target ${i + 1}`, mesh: disc, material: red, m: compose([0, 0, 0], qIdentity()), pick: true, also: ['target'], about: '' })), ...SPOTS.map((_, i) => fixed(-10 - i, 'Rod', cylinder(0.7, 0, 1, 12), rod)), ...shell(lo, hi, { floor: wall, back: wall, side: wall, top: wall }), fixed(-120, 'Light', softBox(s.w * 0.8, 2, D * 0.24, 1, panel.centre), { ...mat('ffffff', 0.5), glow: 0.55 }, { shadow: false })];
  }
  update(dt: number) {
    settle(this.params, this.goal, dt); const k = this.params[0].value, D = -this.box.lo[2]; this.near = ease(this.near, this.inspected === null ? 0 : 1, 0.2, dt); if (this.inspected !== null) this.last = this.inspected;
    SPOTS.forEach(([x, y, z, g], i) => {
      const o = this.off[i]; o.at = ease3(o.at, o.to, 0.07, dt); const zz = z < 0 ? z * D * (1 - 0.35 * (k - 1)) : z * 260 * k; let p = add([x * this.size.w, y * this.size.h, zz], o.at);
      if (i === this.last) { const u = smooth(this.near); p = [p[0] * (1 - u), p[1] * (1 - u), p[2] + (70 - p[2]) * u]; }
      compose(p, qIdentity(), g, this.items[i].m); this.items[i].about = p[2] > 0 ? `This target stands ${Math.round(p[2] / 10)} cm in front of the glass.` : `This target is ${Math.round(-p[2] / 10)} cm behind the glass.`;
      const back = this.box.lo[2], m = this.items[SPOTS.length + i].m; m.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, Math.max(1, p[2] - 2.6 * g - back), 0, p[0], p[1], back, 1]);
    });
  }
  facts(): Fact[] { const z = SPOTS.map((_, i) => this.items[i].m[14]); return [{ label: 'Nearest', value: `${Math.round(Math.max(...z) / 10)} cm in front of the glass`, from: 'computed' }, { label: 'Furthest', value: `${Math.round(-Math.min(...z) / 10)} cm behind it`, from: 'computed' }]; }
  hold(id: number, at: Vec3): Hold { const o = this.off[id], a0 = o.to; return { move: (p) => { const d = add(a0, sub(p, at)); o.to = [d[0], d[1], Math.min(200 - SPOTS[id][2] * (SPOTS[id][2] < 0 ? -this.box.lo[2] : 260), d[2])]; }, end: () => {} }; }
  spread(phase: 'start' | 'move' | 'end', ratio: number) { if (phase === 'start') this.k0 = this.goal.get('reach')!; if (phase === 'move') this.goal.set('reach', Math.min(1.5, Math.max(0, this.k0 * ratio))); }
  private k0 = 1;
  inspect(id: number | null) { this.inspected = id; }
  turn() {}
  restore() { this.off.forEach((o) => { o.to = [0, 0, 0]; }); this.inspected = null; this.goal.set('reach', 1); }
  snapshot() { return { goal: [...this.goal], off: this.off.map((o) => o.to), inspected: this.inspected }; }
  revert(s: any) { this.goal = new Map(s.goal); s.off.forEach((v: Vec3, i: number) => { this.off[i].to = v; }); this.inspected = s.inspected; }
}
export { upright };
