import type { Assembly } from '../geometry/types.ts';
import { add, cross, norm, scale, sub, type Vec3 } from '../geometry/math.ts';
import { apply, compose, qAxis, qIdentity, qMul, qRotate, type Quat } from '../core/mat4.ts';
import { progress, type Explosion } from './explode.ts';
import { beyond, boundsOf, ease, ease3, easeQ, fixed, linear, mat, settle, shell, smooth, softBox } from './kit.ts';
import { param, type Fact, type Hold, type Item, type Lighting, type Param, type Size, type World } from './types.ts';

/** Rigid motion of a part inside the assembly: spin about an axis parallel to z through `c`, then orbit about z. */
export interface Spin { angle: number; c?: [number, number]; orbit?: number }
export interface Drive { label: string; max: number; value: number; unit: string; spin(part: string, turns: number): Spin | null; facts(rpm: number): Fact[] }
export interface AssemblyOptions {
  id: string; title: string; hint: string; examples: string[]; about?: Record<string, string>; also?: Record<string, string[]>;
  explosion: Explosion; drive?: Drive; /** Parts drawn whole in a section, as shafts and gears are in engineering drawings. */ whole?: RegExp; rest: Quat; /** Grow a small model to fill the view. Its true size is then unknown or unhelpful. */ fit?: boolean; known?: boolean;
}
interface Loose { at: Vec3; q: Quat; toAt: Vec3; toQ: Quat }
const TAU = Math.PI * 2, still = (): Loose => ({ at: [0, 0, 0], q: qIdentity(), toAt: [0, 0, 0], toQ: qIdentity() });

/** A machine you can run, cut open, take apart and hold. Used for the gearbox and for imported models. */
export class AssemblyWorld implements World {
  id: string; title: string; hint: string; examples: string[]; ink = 'light' as const; accent: Vec3 = linear([0.98, 0.62, 0.2]);
  items: Item[] = []; box: World['box']; light: Lighting; params: Param[]; running = true; clip: World['clip'] = [0, 0, 1, 1e6]; inspected: number | null = null;
  private asm: Assembly; private o: AssemblyOptions; private goal = new Map<string, number>(); private centre: Vec3; private span: number; private long = 1; private c: Vec3[]; private r: number[];
  private body = still(); private loose = new Map<number, Loose>(); private near = 0; private turns = 0; private size: Size = { w: 326, h: 200 }; private grow = 1; private spreadFrom = 0; private seen = 0; private last: number | null = null;

  constructor(asm: Assembly, o: AssemblyOptions) {
    this.asm = asm; this.o = o; this.id = o.id; this.title = o.title; this.hint = o.hint; this.examples = o.examples;
    const b = asm.parts.map((p) => boundsOf(p.mesh)), lo: Vec3 = [0, 1, 2].map((k) => Math.min(...b.map((x) => x.min[k]))) as Vec3, hi: Vec3 = [0, 1, 2].map((k) => Math.max(...b.map((x) => x.max[k]))) as Vec3;
    this.c = b.map((x) => x.c); this.r = b.map((x) => Math.hypot(...sub(x.max, x.min)) / 2);
    this.centre = scale(add(lo, hi), 0.5); this.span = Math.hypot(...sub(hi, lo)) / 2;
    this.lay();
    this.params = [
      param('apart', 'Taken apart', 0, 1, 0, (v) => (v < 0.005 ? 'Together' : `${Math.round(v * 100)}%`), ['apart', 'explode', 'exploded', 'separation'], 0.01, 0.28),
      param('cut', 'Cut open', 0, 1, 0, (v) => (v < 0.005 ? 'Whole' : `${Math.round(v * 100)}%`), ['cut', 'section', 'slice', 'cutaway'], 0.01, 0.2),
      ...(o.drive ? [param('speed', o.drive.label, 0, o.drive.max, o.drive.value, (v) => `${v.toFixed(v < 10 ? 1 : 0)} ${o.drive!.unit}`, ['speed', 'rpm', 'faster', 'slower'], 0.5, 0.35)] : []),
    ];
    this.running = !!o.drive;
    this.params.forEach((p) => this.goal.set(p.key, p.value));
    this.box = { lo: [0, 0, 0], hi: [0, 0, 0], walls: [] }; this.light = { sun: [0, 1, 0], sunColor: [0, 0, 0], soft: 1, exposure: 1, panels: [], lamps: [] };
    this.resize(this.size);
  }
  private middle: Vec3 = [0, 0, 0];
  /** Measures the assembly when fully apart, to know how far back to stand. */
  private lay() {
    const ends = this.asm.parts.map((_, i) => add(this.c[i], this.o.explosion.to[i])), el: Vec3 = [0, 1, 2].map((k) => Math.min(...ends.map((e) => e[k]))) as Vec3, eh: Vec3 = [0, 1, 2].map((k) => Math.max(...ends.map((e) => e[k]))) as Vec3;
    this.middle = scale(add(el, eh), 0.5); this.long = Math.hypot(...sub(eh, el)) + this.span * 0.5;
  }
  /** Swaps in a better way of taking it apart once the planner has found one. */
  replan(e: Explosion) { this.o.explosion = e; this.lay(); }
  set(key: string, v: number) { if (key === 'apart' && v > 0.2 && (this.goal.get(key) ?? 0) < 0.2) this.body.toAt = [0, 0, 0]; /* the spread needs the whole window */ this.goal.set(key, v); }

  resize(s: Size) {
    this.size = s; const D = Math.max(230, s.w * 0.85), lo: Vec3 = [-s.w / 2, -s.h / 2, -D], hi: Vec3 = [s.w / 2, s.h / 2, 0];
    const mat_ = mat('1f5a4a', 0.62, 4), paint = mat('8b8882', 0.85, 3), side = mat('7b7872', 0.85, 3), top = mat('9a978f', 0.85, 3);
    const pw = s.w * 0.36, pd = D * 0.24, panel = { centre: [0, hi[1] - 1.5, -D * 0.42] as Vec3, u: [pw, 0, 0] as Vec3, v: [0, 0, pd] as Vec3, color: [7.6, 7.3, 6.8] as Vec3 };
    const stripH = s.h * 0.3, strip = { centre: [lo[0] + 1.5, s.h * 0.08, -D * 0.5] as Vec3, u: [0, stripH, 0] as Vec3, v: [0, 0, D * 0.05] as Vec3, color: [3.2, 4, 4.6] as Vec3 };
    this.box = { lo, hi, walls: [linear(side.color), linear(side.color), linear(mat_.color), linear(top.color), linear(paint.color), null] };
    this.light = { sun: norm([-0.42, 1, 0.5]), sunColor: [3.1, 2.95, 2.7], soft: 0.62, exposure: 0.92, panels: [panel, strip, beyond(s)], lamps: [] };
    const parts: Item[] = this.items.filter((i) => i.id >= 0);
    const things = parts.length ? parts : this.asm.parts.map((p, i): Item => ({
      id: i, name: p.name, mesh: p.mesh, material: p.material, m: compose([0, 0, 0], qIdentity()), pick: true, cut: this.o.drive ? !(this.o.whole?.test(p.name)) : true,
      about: Object.entries(this.o.about ?? {}).find(([k]) => p.name.startsWith(k))?.[1], also: Object.entries(this.o.also ?? {}).find(([k]) => p.name.startsWith(k))?.[1],
    }));
    this.items = [...things, ...shell(lo, hi, { floor: mat_, back: paint, side, top }),
      fixed(-120, 'Light', softBox(pw * 2, 2, pd * 2, 1, panel.centre), { ...mat('fffaf0', 0.5), glow: 0.5 }, { shadow: false }), fixed(-121, 'Side light', softBox(2, stripH * 2, D * 0.1, 1, strip.centre), { ...mat('e8f4ff', 0.5), glow: 0.3 }, { shadow: false })];
  }

  private rate = 0;
  update(dt: number, _t: number) {
    settle(this.params, this.goal, dt);
    const v = (k: string) => this.params.find((p) => p.key === k)?.value ?? 0, apart = v('apart'), cut = v('cut');
    this.rate = ease(this.rate, this.running ? v('speed') : 0, 0.4, dt);
    this.turns = (this.turns + this.rate / 60 * dt) % 1000;
    // Real size when it fits. When it does not, it shrinks, and the size readout says so.
    const D = -this.box.lo[2], free = Math.min(this.o.fit ? 1e4 : 1, this.size.h * 0.72 / (this.span * 1.55), this.size.w * 0.62 / (this.span * 2)) , opened = Math.min(free, Math.min(this.size.w * 1.02, 420) / this.long), a = smooth(apart);
    const s = this.grow = free + (opened - free) * a;
    this.body.at = ease3(this.body.at, this.body.toAt, 0.09, dt); this.body.q = easeQ(this.body.q, this.body.toQ, 0.09, dt);
    const R = qMul(this.body.q, this.o.rest), mid = add(scale(this.centre, 1 - a), scale(this.middle, a)), base: Vec3 = add([0, -this.size.h * 0.02, -Math.min(D * 0.4, this.span * free * 0.95) - a * D * 0.06], this.body.at);
    const place = (p: Vec3): Vec3 => add(base, scale(qRotate(R, sub(p, mid)), s));
    this.near = ease(this.near, this.inspected === null ? 0 : 1, 0.2, dt);
    if (this.inspected !== null) { this.last = this.inspected; this.seen += dt; } else if (this.near < 0.01) this.last = null;
    for (const it of this.items) {
      if (it.id < 0) continue;
      const i = it.id, e = this.o.explosion, f = progress(apart, e.start[i]), spin = this.o.drive?.spin(it.name, this.turns) ?? null, l = this.loose.get(i);
      let q: Quat = qIdentity(), c = this.c[i];
      if (spin) { q = qAxis([0, 0, 1], spin.angle); const o: Vec3 = spin.c ? [spin.c[0], spin.c[1], 0] : [0, 0, 0]; c = add(o, qRotate(q, sub(c, o))); if (spin.orbit !== undefined) { const w = qAxis([0, 0, 1], spin.orbit); c = qRotate(w, c); q = qMul(w, q); } }
      let at = place(add(c, scale(e.to[i], f))), rot = qMul(R, q), k = s;
      if (l) { l.at = ease3(l.at, l.toAt, 0.07, dt); l.q = easeQ(l.q, l.toQ, 0.07, dt); at = add(at, l.at); rot = qMul(l.q, rot); }
      if (i === this.last && this.near > 0) { // brought up to the glass and turned slowly
        const u = smooth(this.near), big = Math.max(s, Math.min(3 * s, this.size.h * 0.27 / this.r[i])), show = qMul(qAxis([0.25, 1, 0.1], this.seen * 0.5), qAxis([1, 0, 0], 0.5));
        at = add(scale(at, 1 - u), scale([-this.size.w * 0.1, 0, 14], u)); rot = qMul(show, qMul(qAxis([0, 1, 0], 0), rot)); k = s + (big - s) * u;
        if (u < 1) rot = easeQ(qMul(R, q), rot, 1, -Math.log(Math.max(1e-4, 1 - u)));
      }
      compose(sub(at, scale(qRotate(rot, this.c[i]), k)), rot, k, it.m);
      it.solid = this.last !== null && i !== this.last ? 1 - 0.72 * this.near : 1;
    }
    // The section plane contains the axis and faces the viewer.
    const ax = qRotate(R, [0, 0, 1]), n = norm(cross(ax, cross([0, 0.35, 1], ax))), dist = this.span * s * (1 - cut) * 0.8;
    this.clip = cut > 0.004 && this.near < 0.02 ? [...n, n[0] * base[0] + n[1] * base[1] + n[2] * base[2] + dist] : [0, 0, 1, 1e6];
    // Screws are left whole, as in a section drawing, unless what they hold has been cut away.
    if (this.o.whole) for (const it of this.items) if (it.id >= 0 && /screw|bolt/i.test(it.name)) { const c = apply(it.m, this.c[it.id]); it.cut = c[0] * n[0] + c[1] * n[1] + c[2] * n[2] > this.clip[3]; }
    this.real = s;
  }
  private real = 1;
  facts(): Fact[] {
    const out: Fact[] = [{ label: 'Shown at', value: this.o.known === false ? 'scaled to fit' : Math.abs(this.real - 1) < 0.005 ? 'actual size' : this.real > 2 ? `${this.real.toFixed(this.real < 10 ? 1 : 0)} times actual size` : `${Math.round(this.real * 100)}% of actual size`, from: 'computed' }, { label: 'Parts', value: String(this.asm.parts.length), from: 'design' }];
    if (this.o.explosion.basis === 'radial' && this.asm.parts.length > 1) out.push({ label: 'Taken apart', value: 'spread from the centre, not checked for collisions', from: 'computed' });
    if (this.o.explosion.basis !== 'radial') out.push({ label: 'Takes apart in', value: `${this.o.explosion.order.length} steps`, from: 'computed' });
    return out.concat(this.o.drive?.facts(this.rate) ?? []);
  }
  get basis() { return this.o.explosion.basis; }

  hold(id: number, at: Vec3): Hold {
    const whole = (this.goal.get('apart') ?? 0) < 0.2 && this.inspected === null, L = whole ? this.body : this.loose.get(id) ?? still();
    if (!whole) this.loose.set(id, L);
    const a0 = L.toAt, q0 = L.toQ;
    return { move: (p, turn) => { L.toAt = this.keepIn(add(a0, sub(p, at)), whole); L.toQ = qMul(qAxis([0, 0, 1], turn), q0); }, end: () => {} };
  }
  private keepIn(v: Vec3, whole: boolean): Vec3 { const c = (x: number, l: number) => Math.min(l, Math.max(-l, x)), w = whole ? 0.45 : 1; return [c(v[0], this.size.w * w), c(v[1], this.size.h * w), Math.min(220, Math.max(this.box.lo[2] * w, v[2]))]; }
  spread(phase: 'start' | 'move' | 'end', ratio: number, turn: number) {
    if (phase === 'start') { this.spreadFrom = this.goal.get('apart')!; this.q0 = this.body.toQ; }
    if (phase === 'move') { this.goal.set('apart', Math.min(1, Math.max(0, this.spreadFrom + (ratio - 1) * 0.8))); this.body.toQ = qMul(qAxis([0, 0, 1], turn), this.q0); }
  }
  private q0 = qIdentity();
  inspect(id: number | null) { this.inspected = id; if (id !== null) this.seen = 0; }
  turn(axis: 'x' | 'y' | 'z', deg: number) { this.body.toQ = qMul(qAxis(axis === 'x' ? [1, 0, 0] : axis === 'y' ? [0, 1, 0] : [0, 0, 1], deg / 360 * TAU), this.body.toQ); }
  restore(ids?: number[]) {
    if (!ids) { this.body.toAt = [0, 0, 0]; this.body.toQ = qIdentity(); this.inspected = null; this.loose.forEach((l) => { l.toAt = [0, 0, 0]; l.toQ = qIdentity(); }); } else for (const i of ids) { const l = this.loose.get(i); if (l) { l.toAt = [0, 0, 0]; l.toQ = qIdentity(); } if (this.inspected === i) this.inspected = null; }
  }
  snapshot() { return { goal: [...this.goal], body: [this.body.toAt, this.body.toQ], loose: [...this.loose].map(([k, l]) => [k, l.toAt, l.toQ]), inspected: this.inspected, running: this.running }; }
  revert(s: any) {
    this.goal = new Map(s.goal); [this.body.toAt, this.body.toQ] = s.body; this.inspected = s.inspected; this.running = s.running;
    this.loose.forEach((l) => { l.toAt = [0, 0, 0]; l.toQ = qIdentity(); });
    for (const [k, at, q] of s.loose) { const l = this.loose.get(k) ?? still(); l.toAt = at; l.toQ = q; this.loose.set(k, l); }
  }
}
