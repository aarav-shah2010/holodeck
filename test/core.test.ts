import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generalProjection, project, safeEye, throughGlass, windowProjection } from '../src/core/projection.ts';
import { apply, compose, invertRigid, mul, qAxis, qMul, qRotate, type Quat } from '../src/core/mat4.ts';
import { defaults, restore, windowOnDisplay } from '../src/core/calibration.ts';
import { eyePosition, handPose, solveDistance, solveTilt, triangleScale, type Face } from '../src/core/pose.ts';
import { Tracker } from '../src/core/filter.ts';
import { Gestures, type GestureEvent } from '../src/core/gestures.ts';
import { camera, faceAt, handAt, rng } from '../src/core/synthetic.ts';
import type { Vec3 } from '../src/geometry/math.ts';

const near = (a: number, b: number, e: number, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} expected ${b} ± ${e}, got ${a}`);
const W = 326, H = 200, EYES: Vec3[] = [[0, 0, 600], [140, -60, 420], [-300, 200, 900], [5, 90, 250]];

test('points on the glass stay put wherever the eye is', () => {
  for (const e of EYES) for (const [x, y] of [[-163, -100], [163, 100], [40, -12], [0, 0]]) {
    const p = project(windowProjection(e, W, H, 20, 6000), [x, y, 0]);
    near(p[0], x / (W / 2), 1e-5); near(p[1], y / (H / 2), 1e-5);
  }
});
test('every point is drawn where the sight line crosses the glass', () => {
  const r = rng(3);
  for (let i = 0; i < 500; i++) {
    const e = EYES[i % 4], p: Vec3 = [r() * 400 - 200, r() * 300 - 150, r() * 700 - 560], g = throughGlass(e, p), q = project(windowProjection(e, W, H, 20, 6000), p);
    near(q[0] * W / 2, g[0], 2e-2); near(q[1] * H / 2, g[1], 2e-2);
  }
});
test('aligned projection equals the generalised one', () => {
  for (const e of EYES) {
    const a = windowProjection(e, W, H, 20, 6000), b = generalProjection([-W / 2, -H / 2, 0], [W / 2, -H / 2, 0], [-W / 2, H / 2, 0], e, 20, 6000);
    for (const p of [[10, 20, -300], [-80, 40, 90], [0, 0, -2000]] as Vec3[]) project(a, p).forEach((v, k) => near(v, project(b, p)[k], 1e-4));
  }
});
test('depth is reversed: near 1, far 0', () => {
  const m = windowProjection([0, 0, 600], W, H, 20, 6000);
  near(project(m, [0, 0, 580])[2], 1, 1e-4); near(project(m, [0, 0, -5400])[2], 0, 1e-4);
  assert.ok(project(m, [0, 0, 50])[2] > project(m, [0, 0, -50])[2]);
});
test('bad eye positions are made safe', () => {
  for (const e of [[NaN, 0, 500], [0, 0, 0], [0, 0, -200], [1e9, 0, 600]] as Vec3[]) { const s = safeEye(e); assert.ok(s.every(Number.isFinite) && s[2] >= 180); assert.ok(windowProjection(s, W, H, 20, 6000).every(Number.isFinite)); }
});
test('matrices and quaternions agree', () => {
  const q = qMul(qAxis([0, 1, 0], 0.7), qAxis([1, 0, 0], -0.3)) as Quat, m = compose([3, 4, 5], q, 2), p: Vec3 = [1, -2, 0.5];
  const a = apply(m, p), b = qRotate(q, [2, -4, 1]);
  a.forEach((v, k) => near(v, b[k] + [3, 4, 5][k], 1e-5));
  const i = mul(m, invertRigid(m)); [0, 5, 10, 15].forEach((k) => near(i[k], 1, 1e-5)); near(i[12], 0, 1e-4);
});

test('triangle scale does not change when the head turns', () => {
  const pts: Vec3[] = [[-31.5, 0, 0], [31.5, 0, 0], [0, -64, 0]], d = (a: Vec3, b: Vec3, n = 3) => Math.hypot(...[0, 1, 2].slice(0, n).map((k) => a[k] - b[k]));
  const L: Vec3 = [d(pts[0], pts[1]), d(pts[0], pts[2]), d(pts[1], pts[2])];
  for (const [yaw, pitch] of [[0, 0], [0.6, 0], [0, 0.5], [-0.8, 0.3]]) {
    const q = qMul(qAxis([0, 1, 0], yaw), qAxis([1, 0, 0], pitch)), r = pts.map((p) => qRotate(q, p).map((v) => v * 0.8) as Vec3);
    near(triangleScale(L, [d(r[0], r[1], 2), d(r[0], r[2], 2), d(r[1], r[2], 2)]), 0.8, 1e-9);
  }
});
test('head position is recovered from the camera image, turned or not', () => {
  const cal = { ...defaults(), tilt: 0.08 };
  for (const e of [[0, 0, 600], [150, -40, 500], [-120, 60, 750]] as Vec3[]) for (const yaw of [0, 0.35, -0.5]) {
    const got = eyePosition(faceAt(e, cal, yaw, 0.1), cal, camera, 16 / 9)!;
    near(got[0], e[0], 8, `x yaw ${yaw}`); near(got[1], e[1], 6, 'y'); near(got[2], e[2], 0.04 * e[2], 'z');
  }
});
test('distance and tilt calibration recover the true camera', () => {
  const truth = { ...defaults(), focal: 0.93, tilt: 0.12, faceRatio: 1.1 }, r = rng(5);
  const faces: Face[] = Array.from({ length: 30 }, () => faceAt([0, camera[1] + 0, 297], truth, 0, 0, r, 0.0004));
  const s = solveDistance(faces, 297, 63, 16 / 9)!;
  near(s.focal, 0.93, 0.93 * 0.02); near(s.faceRatio, 1.1, 0.05);
  near(solveTilt((faceAt([0, camera[1], 600], truth).eyes![0][1]), 0.93, 16 / 9), 0.12, 0.004);
  assert.equal(solveDistance(faces.slice(0, 3), 297, 63, 16 / 9), null);
  assert.equal(solveDistance(faces.map((f, i) => (i & 1 ? f : faceAt([0, 0, 420], truth))), 297, 63, 16 / 9), null, 'a viewer who moves is rejected');
});
test('damaged settings fall back to defaults', () => {
  for (const j of [null, '', '{', '5', '{"mmPerPx":0,"focal":"x","camera":[1,2],"ipd":900,"tilt":null}']) assert.deepEqual(restore(j), defaults());
  assert.equal(restore('{"mmPerPx":0.21,"measured":{"display":true}}').mmPerPx, 0.21);
});
test('moving the browser window moves the opening on the display', () => {
  const c = { ...defaults(), mmPerPx: 0.2 };
  assert.deepEqual(windowOnDisplay(c, { x: 0, y: 0, w: 1000, h: 500 }, { w: 1000, h: 1000 }), { cx: 0, cy: 50, w: 200, h: 100 });
});

test('tracker is steady at rest and keeps up in motion', () => {
  const r = rng(9), T = new Tracker(), still: number[] = [], err: number[] = [];
  for (let i = 0, k = 0; i < 1200; i++) {
    const now = i / 120, x = (t: number) => (t < 4 ? 0 : 110 * Math.sin((t - 4) * 3));
    while (k / 30 + 0.05 <= now) { const t = k / 30; T.push([x(t) + (r() - 0.5) * 1.4, 0, 600], t, now); k++; }
    const p = T.at(now); if (!p) continue;
    if (now > 1 && now < 4) still.push(p[0]);
    if (now > 5) err.push(p[0] - x(now));
  }
  const rms = (a: number[]) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
  assert.ok(rms(still) < 0.4, `rest ${rms(still)}`); assert.ok(rms(err) < 8, `motion ${rms(err)}`);
});
test('tracker ignores one wild frame but follows a real jump', () => {
  const T = new Tracker(); let t = 0;
  for (let i = 0; i < 30; i++) T.push([0, 0, 600], t += 1 / 30, t);
  T.push([900, 0, 600], t += 1 / 30, t); assert.ok(Math.abs(T.at(t)![0]) < 1);
  for (let i = 0; i < 30; i++) T.push([500, 0, 600], t += 1 / 30, t);
  near(T.at(t + 0.2)![0], 500, 5);
});

function play(frames: { gap: number; at?: Vec3; twist?: number; side?: string }[][], noise = 0): GestureEvent[] {
  const G = new Gestures(), cal = defaults(), r = rng(4), out: GestureEvent[] = [];
  frames.forEach((hs, i) => { const t = i / 30; out.push(...G.push(hs.flatMap((h) => handPose(handAt(h.at ?? [0, 0, 350], h.gap, h.twist ?? 0, cal, h.side ?? 'right', r, noise), cal, camera, 16 / 9) ?? []), t, t + 0.04)); });
  return out;
}
const rep = <T,>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));
test('pinch, pull and release', () => {
  const ev = play([...rep(10, () => [{ gap: 70 }]), ...rep(20, (i) => [{ gap: 10, at: [i * 4, 0, 350 + i * 5] as Vec3 }]), ...rep(8, () => [{ gap: 70, at: [80, 0, 450] as Vec3 }])], 0.0006);
  assert.deepEqual(ev.filter((e) => e.type !== 'drag').map((e) => e.type), ['grab', 'release']);
  const d = ev.filter((e) => e.type === 'drag').at(-1) as any; assert.ok(d.at[0] > 45 && d.at[2] > 400, JSON.stringify(d.at));
});
test('a dropped or noisy frame does not let go', () => {
  const ev = play([...rep(6, () => [{ gap: 70 }]), ...rep(30, (i) => (i === 12 || i === 13 ? [] : [{ gap: i === 20 ? 60 : 12 }])), ...rep(8, () => [{ gap: 70 }])], 0.0005);
  assert.deepEqual(ev.filter((e) => e.type !== 'drag').map((e) => e.type), ['grab', 'release']);
});
test('a hand that leaves lets go', () => assert.equal(play([...rep(10, () => [{ gap: 10 }]), ...rep(12, () => [])]).at(-1)!.type, 'release'));
test('twist follows the wrist', () => {
  const ev = play([...rep(8, () => [{ gap: 10 }]), ...rep(40, (i) => [{ gap: 10, twist: Math.min(0.7, i * 0.03) }])]);
  near((ev.at(-1) as any).twist, 0.7, 0.05);
});
test('two hands pull apart', () => {
  const two = (d: number, gap = 10) => [{ gap, at: [-d, 0, 350] as Vec3, side: 'left' }, { gap, at: [d, 0, 350] as Vec3 }];
  const ev = play([...rep(6, () => two(40, 70)), ...rep(6, () => two(40)), ...rep(30, (i) => two(40 + Math.min(i, 20) * 2)), ...rep(8, () => two(80, 70))]);
  const s = ev.filter((e) => e.type === 'spread') as any[];
  assert.equal(s[0].phase, 'start'); assert.ok(Math.max(...s.map((e) => e.ratio)) > 1.8); assert.ok(s.some((e) => e.phase === 'end'));
  const g = ev.filter((e) => e.type === 'grab').length, r = ev.filter((e) => e.type === 'release').length; assert.equal(g, r, 'every grab is released');
});

test('a pinch is placed where the fingers are, across the reach of an arm', () => {
  const cal = { ...defaults(), tilt: 0.1 }, off: number[] = [], gap: number[] = [];
  for (const x of [-120, 0, 120]) for (const y of [-40, 40, 110]) for (const z of [250, 350, 480]) for (const twist of [-0.6, 0, 0.6]) {
    const p = handPose(handAt([x, y, z], 40, twist, cal), cal, camera, 16 / 9)!; off.push(Math.hypot(p.at[0] - x, p.at[1] - y, p.at[2] - z) / z); gap.push(Math.abs(p.gap - 40));
  }
  off.sort((a, b) => a - b); // The largest errors are at 25 cm, where the palm is too close for weak perspective to hold well.
  assert.ok(off[off.length >> 1] < 0.025, `median ${off[off.length >> 1]}`); assert.ok(off.at(-1)! < 0.08, `worst ${off.at(-1)}`); assert.ok(Math.max(...gap) < 8, `gap ${Math.max(...gap)}`);
});
test('a hand keeps its hold when the tracker swaps left and right', () => {
  const g = new Gestures(), out: GestureEvent[] = [];
  for (let i = 0; i < 40; i++) out.push(...g.push([{ side: i % 7 === 3 ? 'left' : 'right', at: [i, 0, 350], gap: i < 5 ? 60 : 22, twist: 0 }], i / 30, i / 30 + 0.04));
  assert.deepEqual(out.filter((e) => e.type !== 'drag').map((e) => e.type), ['grab']);
});
