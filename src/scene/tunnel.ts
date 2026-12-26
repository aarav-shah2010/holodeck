import type { Mesh } from '../geometry/types.ts';
import { cylinder, lathe, map, sphere, tube } from '../geometry/cad.ts';
import { project, rasterSpans } from '../geometry/spans.ts';
import { orientOutward } from '../geometry/classify.ts';
import { add, norm, scale, sub, type Vec3 } from '../geometry/math.ts';
import { apply, compose, qAxis, qIdentity, qMul, type Mat4 } from '../core/mat4.ts';
import { Flow, RAKE_Y, RAKE_Z } from '../render/flow.ts';
import type { Extra, Renderer } from '../render/renderer.ts';
import { beyond, boundsOf, ease, ease3, fixed, join, linear, mat, settle, shell, shift, softBox } from './kit.ts';
import { param, type Fact, type Hold, type Item, type Lighting, type Size, type World } from './types.ts';

/** NACA four-digit wing, lofted from root to tip along z. Lengths in mm. */
export function wing(root = 66, tip = 42, span = 104, sweep = 14, m = 0.04, p = 0.4, t = 0.14): Mesh {
  const n = 28, prof: [number, number][] = [];
  const at = (x: number, s: number): [number, number] => { const th = 5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4), c = x < p ? m / (p * p) * (2 * p * x - x * x) : m / (1 - p) ** 2 * (1 - 2 * p + 2 * p * x - x * x), g = Math.atan(x < p ? 2 * m / (p * p) * (p - x) : 2 * m / (1 - p) ** 2 * (p - x)); return [x - s * th * Math.sin(g), c + s * th * Math.cos(g)]; };
  for (let i = 0; i <= n; i++) prof.push(at((1 + Math.cos(i / n * Math.PI)) / 2, 1)); // upper, trailing edge to nose
  for (let i = 1; i < n; i++) prof.push(at((1 - Math.cos(i / n * Math.PI)) / 2, -1));
  const N = prof.length, rows = 16, pos: number[] = [], idx: number[] = [];
  for (let j = 0; j <= rows; j++) { const v = j / rows, a = Math.abs(v * 2 - 1), c = root + (tip - root) * a, z = (v - 0.5) * span; for (const [x, y] of prof) pos.push((x - 0.3) * c + sweep * a, y * c, z); }
  for (let j = 0; j < rows; j++) for (let i = 0; i < N; i++) { const a = j * N + i, b = j * N + (i + 1) % N; idx.push(a, b, b + N, a, b + N, a + N); }
  for (const j of [0, rows]) for (let i = 0; i < n; i++) { const o = j * N, lo = (N - i) % N, lo2 = N - i - 1, q = [o + i, o + lo, o + lo2, o + i, o + lo2, o + i + 1]; if (i === 0) idx.push(...(j ? [q[3], q[4], q[5]] : [q[3], q[5], q[4]])); else if (i === n - 1) idx.push(...(j ? [q[0], q[1], q[2]] : [q[0], q[2], q[1]])); else idx.push(...(j ? q : [q[0], q[2], q[1], q[3], q[5], q[4]])); }
  return orientOutward({ positions: new Float32Array(pos), indices: new Uint32Array(idx) });
}
export function car(): Mesh {
  const paint = mat('d9502e', 0.22), glass = mat('10181f', 0.08), rubber = mat('1a1c1e', 0.8), hub = mat('c9ced2', 0.3, 0, 1), lamp = mat('fff2d0', 0.3, 0, 0, { glow: 0.25 });
  const taper = (m: Mesh, y0: number, h: number, kx: number, kz: number, lean: number) => map(m, (x, y, z) => { const u = Math.max(0, (y - y0) / h); return [x * (1 - kx * u) + lean * u, y, z * (1 - kz * u)]; });
  const body = taper(softBox(112, 21, 46, 8, [0, 0, 0], 1.4, 5), 0, 12, 0.03, 0.09, 0), cabin = taper(softBox(62, 20, 41, 8, [7, 15, 0], 0.8, 5), 8, 18, 0.36, 0.22, 2), roof = softBox(34, 2.4, 29, 1.2, [9, 25.1, 0]);
  const wheel = (x: number, z: number): [Mesh, ReturnType<typeof mat>][] => [[map(lathe([[0, -4], [8.2, -4], [9.6, -2.8], [9.6, 2.8], [8.2, 4], [0, 4]], 36), (a, b, c) => [a + x, b - 10.5, c + z]), rubber], [map(cylinder(5.4, -4.4, 4.4, 24, 0.5), (a, b, c) => [a + x, b - 10.5, c + z]), hub]];
  return join([body, paint], [cabin, glass], [roof, paint], ...[-34, 35].flatMap((x) => [-19.4, 19.4].flatMap((z) => wheel(x, z))), [softBox(3, 4, 8, 1.4, [-54.6, 1.5, 14]), lamp], [softBox(3, 4, 8, 1.4, [-54.6, 1.5, -14]), lamp]);
}

export type ModelKey = 'wing' | 'ball' | 'car' | 'imported';
interface Model { name: string; mesh: Mesh; material: Item['material']; length: number; about: string; also: string[]; angle: number; planform?: number }
const MODELS: Record<Exclude<ModelKey, 'imported'>, () => Model> = {
  wing: () => ({ name: 'Wing', mesh: wing(), material: mat('ece7da', 0.32), length: 54, planform: 54 * 104, angle: 12, also: ['airfoil', 'aerofoil', 'plane wing'], about: 'A tapered wing with a cambered NACA 4414 section. Tilt it up and the lift grows, until the air can no longer follow the top surface and breaks away.' }),
  ball: () => ({ name: 'Ball', mesh: map(sphere(24, 0, 0, 0, 40), (x, y, z) => [x, y, z]), material: mat('e6a11f', 0.3), length: 48, angle: 0, also: ['sphere'], about: 'A smooth ball. The air separates behind its widest point and leaves a broad, unsteady wake.' }),
  car: () => ({ name: 'Car', mesh: car(), material: mat('d9502e', 0.25), length: 112, angle: 0, also: ['vehicle', 'automobile'], about: 'A small car shape. Most of its drag comes from the low-pressure wake behind the tail.' }),
};

/** Marks lattice cells whose centre is inside the mesh, by filling along rays in the wind direction. */
export function voxelise(mesh: Mesh, m: Mat4, origin: Vec3, cell: number, n: { nx: number; ny: number; nz: number }): { mask: Uint32Array; frontal: number; count: number } {
  const local = map(mesh, (x, y, z) => { const p = apply(m, [x, y, z]); return [(p[0] - origin[0]) / cell, (p[1] - origin[1]) / cell, (p[2] - origin[2]) / cell]; });
  const s = rasterSpans(project(local, { u: [0, 0, 1], v: [0, 1, 0], d: [1, 0, 0] }), 0, 0, 1, 0, 0, n.nz, n.ny), mask = new Uint32Array(n.nx * n.ny * n.nz);
  let frontal = 0, count = 0;
  for (let y = 1; y < n.ny - 1; y++) for (let z = 1; z < n.nz - 1; z++) {
    let any = false; const q = y * n.nz + z;
    for (let k = s.offs[q]; k < s.offs[q + 1]; k++) for (let x = Math.max(3, Math.ceil(s.a[k] - 0.5)); x <= Math.min(n.nx - 4, Math.floor(s.b[k] - 0.5)); x++) { const i = x + n.nx * (y + n.ny * z); if (!mask[i]) { mask[i] = 1; count++; any = true; } }
    if (any) frontal++;
  }
  return { mask, frontal, count };
}

export class TunnelWorld implements World {
  id = 'tunnel'; title = 'Wind tunnel'; hint = 'Air computed live in three dimensions. Smoke shows where it goes.'; examples = ['Tilt the wing to 20 degrees', 'Try the car', 'More wind', 'Where does the drag come from?'];
  items: Item[] = []; box: World['box']; light: Lighting; accent: Vec3 = linear([1, 0.72, 0.3]); ink = 'light' as const; running = true; clip: World['clip'] = [0, 0, 1, 1e6]; inspected: number | null = null;
  params = [
    param('angle', 'Angle', -20, 45, 12, (v) => `${Math.round(v)}°`, ['angle', 'tilt', 'pitch', 'angle of attack'], 1, 0.18), param('wind', 'Wind', 0.2, 1, 0.75, (v) => `${Math.round(v * 100)}%`, ['wind', 'speed', 'air speed', 'faster', 'slower'], 0.01, 0.4),
    param('smoke', 'Smoke', 0, 1, 1, (v) => (v < 0.01 ? 'Off' : `${Math.round(v * 100)}%`), ['smoke', 'streamlines'], 0.01, 0.2),
  ];
  model: ModelKey = 'wing'; flow: Flow | null = null; dims = { nx: 128, ny: 72, nz: 56 }; cell = 2.55; origin: Vec3 = [0, 0, 0];
  private goal = new Map(this.params.map((p) => [p.key, p.value])); private at: Vec3 = [0, 0, 0]; private toAt: Vec3 = [0, 0, 0]; private yaw = 0; private toYaw = 0; private grow = 1; private near = 0; private cur!: Model; private own: Model | null = null;
  private stamp = ''; private frontal = 1; private since = 0; private r: Renderer | null = null; private size: Size = { w: 326, h: 200 };

  constructor() { this.box = { lo: [0, 0, 0], hi: [0, 0, 0], walls: [] }; this.light = { sun: [0, 1, 0], sunColor: [0, 0, 0], soft: 1, exposure: 1, panels: [], lamps: [] }; this.cur = MODELS.wing(); this.resize(this.size); }
  set(k: string, v: number) { this.goal.set(k, v); }
  /** Puts a model of the viewer's own in the air stream, scaled to a sensible size. */
  adopt(name: string, mesh: Mesh, material: Item['material']) {
    const b = boundsOf(mesh), size = sub(b.max, b.min), k = Math.min(100 / size[0], 70 / size[1], 90 / size[2]);
    this.own = { name, mesh: map(mesh, (x, y, z) => scale(sub([x, y, z], b.c), k)), material, length: size[0] * k, angle: 0, also: ['my model', 'imported model'], about: 'Your own model, scaled to fit the tunnel.' };
    this.use('imported');
  }
  use(k: ModelKey): string | null {
    if (k === 'imported' && !this.own) return 'Open a 3D file first, then ask for your model.';
    this.model = k; this.cur = k === 'imported' ? this.own! : MODELS[k](); this.goal.set('angle', this.cur.angle); this.toAt = [0, 0, 0]; this.toYaw = 0; this.inspected = null; this.build(); return null;
  }
  act(o: { op: string; [k: string]: unknown }) { return o.op === 'use' ? this.use(o.model as ModelKey) : 'The wind tunnel cannot do that.'; }

  resize(s: Size) {
    this.size = s; const cell = s.w / 128, ny = Math.min(88, Math.floor(s.h / cell / 4) * 4), nz = 56, D = nz * cell + 2;
    if (ny !== this.dims.ny && this.flow) { this.flow.destroy(); this.flow = null; }
    this.dims = { nx: 128, ny, nz }; this.cell = cell; this.origin = [-s.w / 2, -ny * cell / 2, -D]; this.box.lo = [-s.w / 2, -s.h / 2, -D]; this.box.hi = [s.w / 2, s.h / 2, 0];
    this.grow = cell / 2.55 * Math.min(1, ny / 72);
    if (!this.flow && this.r) this.attach(this.r);
    this.build();
  }
  private build() {
    const { lo, hi } = this.box, s = this.size, D = -lo[2], floor = mat('4b5c66', 0.42, 3), back = mat('3e5563', 0.75, 3), side = mat('3e5563', 0.7, 3), top = mat('3e5563', 0.7, 3);
    this.box.walls = [linear(side.color), linear(side.color), linear(floor.color), linear(top.color), linear(back.color), null];
    const panel = { centre: [0, hi[1] - 1.5, -D * 0.45] as Vec3, u: [s.w * 0.42, 0, 0] as Vec3, v: [0, 0, D * 0.1] as Vec3, color: [9, 9.3, 9.8] as Vec3 };
    this.light = { sun: norm([-0.25, 1, 0.45]), sunColor: [3.6, 3.6, 3.6], soft: 0.4, exposure: 0.95, panels: [panel, beyond(s, 0.8)], lamps: [], beyond: [0.3, 0.32, 0.35] };
    const jets: Mesh[] = [];
    for (let z = 0; z < RAKE_Z; z++) for (let y = 0; y < RAKE_Y; y++) jets.push(map(tube(0.5, 0.95, 0, 6, 8), (a, b, c) => [lo[0] + c, this.origin[1] + this.cell * (0.5 + (0.14 + 0.72 * (y + 0.5) / RAKE_Y) * (this.dims.ny - 1)) + a, this.origin[2] + this.cell * (0.5 + (0.12 + 0.76 * (z + 0.5) / RAKE_Z) * (this.dims.nz - 1)) + b]));
    this.items = [
      { id: 0, name: this.cur.name, mesh: this.cur.mesh, material: this.cur.material, m: compose([0, 0, 0], qIdentity()), pick: true, about: this.cur.about, also: ['model', 'object', ...this.cur.also] },
      fixed(-10, 'Support', map(cylinder(0.9, 0, 1, 20), (x, y, z) => [x, z, y]), mat('8d99a3', 0.3, 0, 1)), ...shell(lo, hi, { floor, back, side, top }),
      fixed(-20, 'Smoke jets', join(...jets), mat('a8b4bd', 0.35, 0, 1), { shadow: false }), fixed(-120, 'Light', softBox(s.w * 0.84, 2, D * 0.2, 1, panel.centre), { ...mat('f4f9ff', 0.5), glow: 0.6 }, { shadow: false }),
    ];
    this.stamp = '';
  }
  attach(r: Renderer): Extra { this.r = r; if (!this.flow) { this.flow = new Flow(r, this.dims); this.stamp = ''; } const self = this; return { compute: (e, s) => self.flow?.compute(e, s), draw: (p) => self.flow?.draw(p) }; }

  update(dt: number) {
    settle(this.params, this.goal, dt); const v = (k: string) => this.params.find((p) => p.key === k)!.value;
    this.at = ease3(this.at, this.toAt, 0.08, dt); this.yaw = ease(this.yaw, this.toYaw, 0.1, dt); this.near = ease(this.near, this.inspected === null ? 0 : 1, 0.2, dt);
    const D = this.dims.nz * this.cell, home: Vec3 = [-this.size.w * 0.13, 0, -D * 0.5], q = qMul(qAxis([0, 1, 0], this.yaw), qAxis([0, 0, 1], -v('angle') * Math.PI / 180)), at = add(home, this.at), it = this.items[0];
    compose(at, q, this.grow, it.m);
    const foot = this.box.lo[1], s = this.items[1]; s.m.set([1, 0, 0, 0, 0, Math.max(1, at[1] - foot), 0, 0, 0, 0, 1, 0, at[0], foot, at[2], 1]);
    const f = this.flow; if (!f) return;
    f.origin = this.origin; f.cell = this.cell; f.running = this.running; f.visible = v('smoke'); f.speed = 0.025 + 0.06 * v('wind');
    // A moving solid is re-cut into the lattice as it goes, at most 20 times a second.
    this.since += dt; const key = Array.from(it.m, (x) => x.toFixed(2)).join() + this.model + this.dims.ny;
    if (key !== this.stamp && this.since > 0.05) { this.stamp = key; this.since = 0; const x = voxelise(it.mesh, it.m, this.origin, this.cell, this.dims); f.setSolid(x.mask); this.frontal = Math.max(1, x.frontal); }
    if (!Object.values(f.load).every(Number.isFinite)) f.restart();
  }
  get coefficients() { const f = this.flow, q = f ? 0.5 * f.speed ** 2 * (this.cur.planform ? this.cur.planform * (this.grow / this.cell) ** 2 : this.frontal) : 1; return f ? { drag: f.load.drag / q, lift: f.load.lift / q, re: f.speed * this.cur.length * this.grow / this.cell / f.viscosity } : { drag: 0, lift: 0, re: 0 }; }
  facts(): Fact[] {
    const c = this.coefficients, w = this.flow && this.flow.steps > 900;
    return [{ label: 'Drag coefficient', value: w ? c.drag.toFixed(2) : 'settling', from: 'simulated' }, { label: 'Lift coefficient', value: w ? c.lift.toFixed(2) : 'settling', from: 'simulated' }, { label: 'Reynolds number', value: `about ${Math.round(c.re / 10) * 10}`, from: 'computed' }, { label: 'Air cells', value: (this.dims.nx * this.dims.ny * this.dims.nz).toLocaleString('en'), from: 'computed' }];
  }
  hold(_id: number, at: Vec3): Hold {
    const a0 = this.toAt, g0 = this.goal.get('angle')!; const c = (x: number, l: number) => Math.min(l, Math.max(-l, x)), H = this.dims.ny * this.cell, D = this.dims.nz * this.cell;
    return { move: (p, turn) => { const d = add(a0, sub(p, at)); this.toAt = [c(d[0], this.size.w * 0.2), c(d[1], H * 0.22), c(d[2], D * 0.2)]; this.goal.set('angle', Math.min(45, Math.max(-20, g0 - turn * 180 / Math.PI))); }, end: () => {} };
  }
  spread(phase: 'start' | 'move' | 'end', _r: number, turn: number) { if (phase === 'start') this.a0 = this.goal.get('angle')!; if (phase === 'move') this.goal.set('angle', Math.min(45, Math.max(-20, this.a0 - turn * 180 / Math.PI))); }
  private a0 = 0;
  inspect(id: number | null) { this.inspected = id; }
  turn(axis: 'x' | 'y' | 'z', deg: number) { if (axis === 'y') this.toYaw += deg * Math.PI / 180; else this.goal.set('angle', Math.min(45, Math.max(-20, this.goal.get('angle')! - deg))); }
  restore() { this.toAt = [0, 0, 0]; this.toYaw = 0; this.inspected = null; this.goal.set('angle', this.cur.angle); }
  snapshot() { return { goal: [...this.goal], at: this.toAt, yaw: this.toYaw, model: this.model, running: this.running }; }
  revert(s: any) { if (s.model !== this.model) this.use(s.model); this.goal = new Map(s.goal); this.toAt = s.at; this.toYaw = s.yaw; this.running = s.running; }
}
export { shift };
