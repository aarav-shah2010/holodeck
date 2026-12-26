import { frameOf, type Vec3 } from '../geometry/math.ts';
import type { Material, Mesh } from '../geometry/types.ts';

/* A tiny solid-modelling kit: enough to build believable machines from extrusions and turned profiles. */
export type P2 = [number, number];
const TAU = Math.PI * 2;

export const circle = (r: number, seg = 48, cx = 0, cy = 0, phase = 0): P2[] =>
  Array.from({ length: seg }, (_, i) => { const a = phase + (i / seg) * TAU; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });
export const polygon = (r: number, sides: number, cx = 0, cy = 0, phase = 0) => circle(r, sides, cx, cy, phase);
export function roundRect(w: number, h: number, r: number, cx = 0, cy = 0, seg = 6): P2[] {
  const out: P2[] = [];
  const c: [number, number, number][] = [[w / 2 - r, h / 2 - r, 0], [-w / 2 + r, h / 2 - r, 1], [-w / 2 + r, -h / 2 + r, 2], [w / 2 - r, -h / 2 + r, 3]];
  for (const [x, y, q] of c) for (let i = 0; i <= seg; i++) {
    const a = (q + i / seg) * (Math.PI / 2);
    out.push([cx + x + r * Math.cos(a), cy + y + r * Math.sin(a)]);
  }
  return out;
}
export function sector(r0: number, r1: number, a0: number, a1: number, seg = 16): P2[] {
  const out: P2[] = [];
  for (let i = 0; i <= seg; i++) { const a = a0 + ((a1 - a0) * i) / seg; out.push([r1 * Math.cos(a), r1 * Math.sin(a)]); }
  for (let i = seg; i >= 0; i--) { const a = a0 + ((a1 - a0) * i) / seg; out.push([r0 * Math.cos(a), r0 * Math.sin(a)]); }
  return out;
}

const area2 = (p: P2[]) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0);
const ccw = (p: P2[]) => (area2(p) >= 0 ? p : p.slice().reverse());
const cw = (p: P2[]) => (area2(p) < 0 ? p : p.slice().reverse());

/** Ear clipping with hole bridging. */
export function triangulate(outer: P2[], holes: P2[][]): { pts: P2[]; tris: number[] } {
  const pts: P2[] = [];
  const add = (loop: P2[]) => loop.map((p) => pts.push(p) - 1);
  let ring = add(ccw(outer));
  const hs = holes.map((h) => add(cw(h))).map((h) => {
    let m = 0;
    h.forEach((i, k) => { if (pts[i][0] > pts[h[m]][0]) m = k; });
    return { h, m, x: pts[h[m]][0] };
  }).sort((a, b) => b.x - a.x);
  const cr = (a: P2, b: P2, c: P2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inTri = (p: P2, a: P2, b: P2, c: P2) => cr(a, b, p) >= 0 && cr(b, c, p) >= 0 && cr(c, a, p) >= 0;
  for (const { h, m } of hs) {
    // Bridge from the hole's rightmost point to a visible outline vertex.
    const M = pts[h[m]];
    let bx = Infinity, bi = -1;
    for (let i = 0; i < ring.length; i++) {
      const a = pts[ring[i]], b = pts[ring[(i + 1) % ring.length]];
      if (a[1] <= M[1] && b[1] >= M[1] && a[1] !== b[1]) {
        const x = a[0] + ((M[1] - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
        if (x >= M[0] - 1e-9 && x < bx) { bx = x; bi = a[0] > b[0] ? i : (i + 1) % ring.length; }
      }
    }
    if (bi < 0) throw new Error('hole outside outline');
    const I: P2 = [bx, M[1]], P = pts[ring[bi]];
    let best = Infinity;
    for (let i = 0; i < ring.length; i++) {
      const q = pts[ring[i]];
      if (q[0] < M[0] || q === P) continue;
      const inside = M[1] < P[1] ? inTri(q, M, I, P) : inTri(q, M, P, I);
      const a = pts[ring[(i + ring.length - 1) % ring.length]], b = pts[ring[(i + 1) % ring.length]];
      if (inside && cr(a, q, b) <= 0) {
        const t = Math.abs(M[1] - q[1]) / (q[0] - M[0] + 1e-12);
        if (t < best) { best = t; bi = i; }
      }
    }
    ring = [...ring.slice(0, bi + 1), ...h.slice(m), ...h.slice(0, m), h[m], ...ring.slice(bi)];
  }
  const tris: number[] = [];
  const r = ring.slice();
  let guard = r.length * r.length + 10;
  while (r.length > 3 && guard-- > 0) {
    let cut = false;
    for (let i = 0; i < r.length; i++) {
      const ia = r[(i + r.length - 1) % r.length], ib = r[i], ic = r[(i + 1) % r.length];
      const a = pts[ia], b = pts[ib], c = pts[ic];
      const s = cr(a, b, c);
      if (s < 0) continue;
      if (s <= 1e-12) { if (s === 0 && (a[0] - b[0]) * (c[0] - b[0]) + (a[1] - b[1]) * (c[1] - b[1]) > 0) { /* spike */ } r.splice(i, 1); cut = true; break; }
      let ok = true;
      for (const k of r) {
        const q = pts[k];
        if (k === ia || k === ib || k === ic || (q[0] === a[0] && q[1] === a[1]) || (q[0] === b[0] && q[1] === b[1]) || (q[0] === c[0] && q[1] === c[1])) continue;
        if (inTri(q, a, b, c)) { ok = false; break; }
      }
      if (!ok) continue;
      tris.push(ia, ib, ic); r.splice(i, 1); cut = true; break;
    }
    if (!cut) break;
  }
  if (r.length === 3) tris.push(r[0], r[1], r[2]);
  return { pts, tris };
}

export function extrude(outer: P2[], holes: P2[][], z0: number, z1: number): Mesh {
  const { pts, tris } = triangulate(outer, holes);
  const n = pts.length, pos: number[] = [], ix: number[] = [];
  for (const z of [z0, z1]) for (const p of pts) pos.push(p[0], p[1], z);
  for (let i = 0; i < tris.length; i += 3) {
    ix.push(tris[i], tris[i + 2], tris[i + 1], n + tris[i], n + tris[i + 1], n + tris[i + 2]);
  }
  let s = 0;
  for (const loop of [outer, ...holes]) {
    for (let i = 0; i < loop.length; i++) { const a = s + i, b = s + ((i + 1) % loop.length); ix.push(a, b, n + b, a, n + b, n + a); }
    s += loop.length;
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(ix) };
}

/** Turn a closed (r, z) profile about the z axis. */
export function lathe(profile: P2[], seg = 72): Mesh {
  const prof = ccw(profile), n = prof.length, pos: number[] = [], ix: number[] = [];
  for (let j = 0; j < seg; j++) {
    const a = (j / seg) * TAU, c = Math.cos(a), s = Math.sin(a);
    for (const [r, z] of prof) pos.push(r * c, r * s, z);
  }
  for (let j = 0; j < seg; j++) for (let i = 0; i < n; i++) {
    const i2 = (i + 1) % n, a = j * n + i, b = j * n + i2, c = ((j + 1) % seg) * n + i, d = ((j + 1) % seg) * n + i2;
    if (prof[i][0] === 0 && prof[i2][0] === 0) continue;
    if (prof[i][0] !== 0) ix.push(a, c, prof[i2][0] !== 0 ? d : b);
    if (prof[i2][0] !== 0) ix.push(a, d, b);
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(ix) };
}
export const cylinder = (r: number, z0: number, z1: number, seg = 48, ch = 0) =>
  lathe(ch ? [[0, z0], [r - ch, z0], [r, z0 + ch], [r, z1 - ch], [r - ch, z1], [0, z1]] : [[0, z0], [r, z0], [r, z1], [0, z1]], seg);
export const tube = (r0: number, r1: number, z0: number, z1: number, seg = 72, ch = 0) =>
  lathe(ch ? [[r0, z0], [r1 - ch, z0], [r1, z0 + ch], [r1, z1 - ch], [r1 - ch, z1], [r0, z1]] : [[r0, z0], [r1, z0], [r1, z1], [r0, z1]], seg);
export const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
  extrude([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], [], z0, z1);
export function sphere(r: number, cx: number, cy: number, cz: number, seg = 14): Mesh {
  const prof: P2[] = [];
  for (let i = 0; i <= seg / 2; i++) { const a = -Math.PI / 2 + (i / (seg / 2)) * Math.PI; prof.push([i === 0 || i === seg / 2 ? 0 : r * Math.cos(a), r * Math.sin(a)]); }
  return move(lathe(prof, seg), [cx, cy, cz]);
}
export function torus(R: number, r: number, z: number, seg = 96, m = 12): Mesh {
  return lathe(Array.from({ length: m }, (_, i) => [R + r * Math.cos((i / m) * TAU), z + r * Math.sin((i / m) * TAU)] as P2), seg);
}

export const move = (m: Mesh, t: Vec3): Mesh => map(m, (x, y, z) => [x + t[0], y + t[1], z + t[2]]);
export const flipZ = (m: Mesh, z = 0): Mesh => map(m, (x, y, q) => [x, -y, 2 * z - q]);
export function spin(m: Mesh, a: number): Mesh { const c = Math.cos(a), s = Math.sin(a); return map(m, (x, y, z) => [x * c - y * s, x * s + y * c, z]); }
/** Re-aim a mesh modelled along +z so that it points along d, based at `at`. */
export function aim(m: Mesh, d: Vec3, at: Vec3): Mesh {
  const f = frameOf(d);
  return map(m, (x, y, z) => [0, 1, 2].map((k) => at[k] + f.u[k] * x + f.v[k] * y + f.d[k] * z) as Vec3);
}
export function map(m: Mesh, f: (x: number, y: number, z: number) => Vec3): Mesh {
  const p = new Float32Array(m.positions.length);
  for (let i = 0; i < p.length; i += 3) p.set(f(m.positions[i], m.positions[i + 1], m.positions[i + 2]), i);
  return { ...m, positions: p };
}

/** Merge shells. Give each a material to paint one part in several finishes. */
export function join(...shells: (Mesh | [Mesh, Material])[]): Mesh {
  const ms = shells.map((s) => (Array.isArray(s) ? s : [s, null]) as [Mesh, Material | null]);
  const np = ms.reduce((s, [m]) => s + m.positions.length, 0), ni = ms.reduce((s, [m]) => s + m.indices.length, 0);
  const positions = new Float32Array(np), indices = new Uint32Array(ni);
  const painted = ms.some(([, c]) => c), surf = painted ? new Uint8Array((np / 3) * 8) : undefined;
  let p = 0, q = 0;
  for (const [m, c] of ms) {
    positions.set(m.positions, p);
    for (let i = 0; i < m.indices.length; i++) indices[q + i] = m.indices[i] + p / 3;
    if (surf && c) for (let i = 0; i < m.positions.length / 3; i++)
      surf.set([...c.color.map((x) => Math.round(x * 255)), c.lit ? 254 : 255, Math.round(c.metallic * 255), Math.round(c.roughness * 255), c.pattern ?? 0, Math.round((c.lit ?? c.glow ?? 0) * 255)], (p / 3 + i) * 8);
    p += m.positions.length; q += m.indices.length;
  }
  return { positions, indices, surf };
}

/** Socket-head cap screw. Head seats on z = 0 and the shank runs down to -len. */
export function capScrew(d: number, L: number, headH = d, headR = d * 0.9): Mesh {
  const r = d / 2, s = Math.max(24, Math.round(d * 8));
  const hex = polygon(d * 0.46, 6);
  return join(
    lathe([[0, -L], [r * 0.72, -L], [r, -L + r * 0.4], [r, 0], [0, 0]], s),
    cylinder(headR, 0, headH * 0.45, s),
    extrude(circle(headR, s), [hex], headH * 0.45, headH * 0.92),
    extrude(circle(headR * 0.93, s), [hex], headH * 0.92, headH),
  );
}

/** Deep-groove ball bearing as one unit, faces at z0 and z1. */
export function bearing(r0: number, r1: number, z0: number, z1: number, steel: Material, shield: Material): Mesh {
  const w = (r1 - r0) * 0.27, zc = (z0 + z1) / 2, rm = (r0 + r1) / 2, br = Math.min((r1 - r0) * 0.29, (z1 - z0) * 0.36);
  const n = Math.max(7, Math.floor((TAU * rm) / (br * 2.7)));
  return join(
    [tube(r0, r0 + w, z0, z1, 72, 0.25), steel], [tube(r1 - w, r1, z0, z1, 72, 0.25), steel],
    [tube(r0 + w * 0.96, r1 - w * 0.96, zc - br * 0.35, zc + br * 0.35, 72), shield],
    ...Array.from({ length: n }, (_, i) => [sphere(br, rm * Math.cos((i / n) * TAU), rm * Math.sin((i / n) * TAU), zc), steel] as [Mesh, Material]),
  );
}

const DEG = Math.PI / 180;
/** Spur gear outline with a straight-flanked 20 degree tooth. */
export function gearOutline(teeth: number, module: number, phase = 0, internal = false, backlash = 0.07): P2[] {
  const rp = (teeth * module) / 2, half = (Math.PI * module) / 4 - backlash, t = Math.tan(20 * DEG);
  const s = internal ? -1 : 1;
  const tip = { r: rp + s * module * 0.94, h: half - t * module * 0.94 }, root = { r: rp - s * module * 1.22, h: half + t * module * 1.15 };
  const out: P2[] = [], pitch = TAU / teeth;
  const push = (r: number, a: number) => out.push([r * Math.cos(a), r * Math.sin(a)]);
  for (let i = 0; i < teeth; i++) {
    const c = phase + i * pitch;
    push(root.r, c - root.h / root.r); push(rp, c - half / rp); push(tip.r, c - tip.h / tip.r);
    push(tip.r, c + tip.h / tip.r); push(rp, c + half / rp); push(root.r, c + root.h / root.r);
  }
  return out;
}
export const deg = (d: number) => d * DEG;
