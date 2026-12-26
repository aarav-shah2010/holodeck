import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gearOutline, type P2 } from '../src/geometry/cad.ts';
import { gearbox, gearSpin, RATIO, TEETH } from '../src/scene/gearbox.ts';
import { fromPlan, progress } from '../src/scene/explode.ts';
import { hubActuator } from '../src/scene/actuator.ts';
import { apply } from '../src/core/mat4.ts';
import { gpuMesh, STRIDE } from '../src/render/mesh.ts';

const baked = JSON.parse(readFileSync(new URL('../assets/gearbox.json', import.meta.url), 'utf8'));
const inside = (p: P2, poly: P2[]) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [a, b] = poly[i], [d, e] = poly[j]; if (b > p[1] !== e > p[1] && p[0] < (d - a) * (p[1] - b) / (e - b) + a) c = !c; } return c; };
const turn = (poly: P2[], a: number, x = 0, y = 0): P2[] => poly.map(([u, v]) => [u * Math.cos(a) - v * Math.sin(a) + x, u * Math.sin(a) + v * Math.cos(a) + y]);
const edgeGap = (p: P2, poly: P2[]) => { let m = Infinity; for (let i = 0; i < poly.length; i++) { const [a, b] = [poly[i], poly[(i + 1) % poly.length]], dx = b[0] - a[0], dy = b[1] - a[1], t = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))); m = Math.min(m, Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1])); } return m; };

test('gears stay in mesh as they turn', () => {
  let worst = 0;
  for (let k = 0; k < 40; k++) {
    const turns = k / 40 * 0.11, s = gearSpin('Sun gear', turns)!, sun = turn(gearOutline(TEETH.sun, 1), s.angle), ring = gearOutline(TEETH.ring, 1, 0, true);
    for (const i of [1, 2]) {
      const p = gearSpin(`Planet gear ${i}`, turns)!, own = turn(gearOutline(TEETH.planet, 1, 10 * Math.PI / 180), p.angle, ...p.c!), planet = turn(own, p.orbit!);
      for (const q of planet) { if (inside(q, sun)) worst = Math.max(worst, edgeGap(q, sun)); if (!inside(q, ring)) worst = Math.max(worst, edgeGap(q, ring)); }
    }
  }
  assert.ok(worst < 0.12, `teeth overlap by ${worst.toFixed(3)} mm`);
});
test('ratio follows from the teeth', () => { assert.equal(RATIO, 4); assert.ok(Math.abs(gearSpin('Sun gear', 1)!.angle - 4 * gearSpin('Planet carrier', 1)!.angle) < 1e-12); });
test('explosion keeps the verified order at every moment', () => {
  const e = fromPlan(baked.ext, baked.plan, 3), S = baked.plan.steps;
  assert.equal(e.basis, 'collision-free');
  for (let u = 0; u <= 1; u += 0.02) for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) {
    const a = S[i].moves[0], b = S[j].moves[0].part, d = Math.sign(a.path[0][2]), off = (p: number) => e.to[p][2] * progress(u, e.start[p]);
    assert.ok((off(a.part) - off(b)) * d >= -1e-9, `step ${i} falls behind step ${j} at ${u}`);
  }
});
test('baked plan matches the model', () => { const a = hubActuator(); assert.equal(a.parts.length, baked.parts); assert.equal(new Set(baked.plan.steps.flatMap((s: any) => s.moves.map((m: any) => m.part))).size, baked.parts - 1, 'everything comes off the housing'); });
test('assembled parts coincide with the design, exploded parts stay near the window', () => {
  const w = gearbox(baked); w.resize({ w: 326, h: 200 });
  for (let i = 0; i < 200; i++) w.update(1 / 60, i / 60);
  const c = w.items.find((x) => x.name === 'Housing')!, o = w.items.find((x) => x.name === 'Output flange')!, d = apply(c.m, [0, 0, 0]).map((v, k) => v - apply(o.m, [0, 0, 0])[k]);
  assert.ok(Math.hypot(...d) < 1e-3, 'flange and housing share an origin');
  w.set('apart', 1); for (let i = 0; i < 400; i++) w.update(1 / 60, i / 60);
  for (const it of w.items) if (it.id >= 0) { const g = gpuMesh(it.mesh, it.material), p = apply(it.m, [(g.min[0] + g.max[0]) / 2, (g.min[1] + g.max[1]) / 2, (g.min[2] + g.max[2]) / 2]); assert.ok(Math.abs(p[0]) < 170 && p[2] < 130 && p[2] > -280, `${it.name} at ${p.map(Math.round)}`); }
});
test('mesh preparation keeps corners sharp and curves smooth', () => {
  const g = gpuMesh(hubActuator().parts.find((p) => p.name === 'Planet pin 1')!.mesh, { color: [1, 1, 1], metallic: 0, roughness: 1 }), n = new Int8Array(g.vertices);
  for (let i = 0; i < g.vertices.byteLength; i += STRIDE) { const l = Math.hypot(n[i + 12], n[i + 13], n[i + 14]); assert.ok(l > 124 && l < 130); }
  assert.ok(g.indices.length > 300 && Math.max(...g.indices) < g.vertices.byteLength / STRIDE);
});
