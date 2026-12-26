import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { Director } from '../src/ask/director.ts';
import { loadAssembly } from '../src/io/index.ts';
import { prepare } from '../src/geometry/index.ts';
import { teardown } from '../src/geometry/planner.ts';
import { realCollisions, verifyPlan } from '../src/geometry/verify.ts';
import { sphere } from '../src/geometry/cad.ts';
import { compose, qAxis, qIdentity } from '../src/core/mat4.ts';
import { gearbox } from '../src/scene/gearbox.ts';
import { imported, improve } from '../src/scene/imported.ts';
import { overlap, RoomWorld } from '../src/scene/room.ts';
import { TunnelWorld, voxelise } from '../src/scene/tunnel.ts';
import type { World } from '../src/scene/types.ts';
import { centreOf, pick } from '../src/app/pick.ts';
import { wav } from '../src/app/listen.ts';

const read = (p: string) => readFileSync(new URL(p, import.meta.url)), size = { w: 300, h: 190 };
const box = () => { const w = gearbox(JSON.parse(read('../assets/gearbox.json').toString())); w.resize(size); w.update(0.02); return w; };
const run = (w: World, s = 3) => { for (let t = 0; t < s; t += 1 / 30) w.update(1 / 30); };
const talk = (w: World, answers: any[] = []) => { const seen: any[] = [], host = { world: w, model: false, async go() { return 'closed'; }, async think(b: any) { seen.push(b); return answers.shift() ?? { error: 'No model.' }; } }; const d = new Director(host as any); d.opened(w); return { d, seen }; };
const clear = (w: RoomWorld) => { const S = (w as any).placed.filter((p: any) => !p.piece.flat && !p.piece.hangs); for (const a of S) for (const b of S) if (a.id < b.id) assert.ok(overlap(a, b) < 1, `${a.piece.kind} runs into ${b.piece.kind}`); };

test('furniture never ends up inside other furniture, whatever is asked', async () => {
  const w = new RoomWorld(); w.resize(size); run(w, 0.1); const { d } = talk(w); clear(w);
  for (const s of ['Put the armchair by the window', 'add a desk in the corner', 'add a chair next to the sofa', 'put the bookshelf in the middle', 'add a dining table', 'add an armchair', 'move the plant next to the bookshelf']) { await d.ask(s); clear(w); }
  const sofa = w.items.find((i) => i.name === 'Sofa')!, h = w.hold!(sofa.id, centreOf(sofa))!; for (let k = 0; k < 40; k++) { h.move([k * 8 - 160, 0, -k * 3], k * 0.1); run(w, 0.04); } h.end(); run(w, 1); clear(w);
});
test('undo returns a scene exactly', async () => {
  const w = box(), { d } = talk(w), was = JSON.stringify(w.snapshot());
  for (const s of ['take it apart', 'hide the housing', 'show me the planet gears']) await d.ask(s);
  for (let i = 0; i < 3; i++) await d.ask('undo'); assert.equal(JSON.stringify(w.snapshot()), was); assert.ok(w.items.every((i) => !i.hidden));
});
test('putting it back together also brings it back to the middle', async () => {
  const w = box(), { d } = talk(w), i = w.items.find((x) => x.name === 'Housing')!, h = w.hold!(i.id, centreOf(i))!; h.move([90, 40, 30], 0.4); h.end(); run(w);
  assert.ok(Math.hypot(...w.body.at) > 40); await d.ask('put it back together'); run(w); assert.ok(Math.hypot(...w.body.at) < 0.5);
});
test('a language model gets one chance to correct itself, and nothing happens if it cannot', async () => {
  const bad = { say: 'Done!', ops: [{ op: 'set', param: 'cut', value: 1 }, { op: 'hide', target: ['flux capacitor'] }] }, good = { say: 'The cap is hidden.', ops: [{ op: 'hide', target: ['End cap'] }] };
  let w = box(), t = talk(w, [bad, good]), r = await t.d.ask('get rid of the thing at the back would you'); assert.ok(r.ok); assert.equal(r.from, 'AI'); assert.match(r.did!, /end cap/i); assert.match(t.seen[1].errors[0], /flux capacitor/); assert.ok(w.items.find((i) => i.name === 'End cap')!.hidden);
  w = box(); t = talk(w, [bad, bad, bad]); const was = JSON.stringify(w.snapshot()); r = await t.d.ask('get rid of the thing at the back would you'); assert.ok(!r.ok); assert.equal(JSON.stringify(w.snapshot()), was, 'half of a refused answer was carried out');
});
test('hostile or malformed model answers do nothing', async () => {
  for (const ops of [[{ op: 'eval', code: '1' }], [null], ['x'], [{ op: 'set', param: '__proto__', value: 1 }], [{ op: 'set', param: 'cut', value: NaN }], [{ op: 'set', param: 'cut', value: 1e9 }], [{ op: 'inspect', target: [{}] }]]) {
    const w = box(), was = JSON.stringify(w.snapshot()), r = await talk(w, [{ say: 'ok', ops }, { say: 'ok', ops }, { say: 'ok', ops }]).d.ask('do that thing we talked about'); assert.ok(!r.ok || JSON.stringify(w.snapshot()) === was, JSON.stringify(ops));
  }
});
test('picking finds what is in front, and not what has been cut away', () => {
  const w = box(); run(w, 0.5); const eye: [number, number, number] = [0, 0, 600]; let right = 0, all = 0;
  for (const i of w.items.filter((x) => /Output flange|End cap|Housing/.test(x.name))) { const h = pick(w, eye, centreOf(i)); if (h) { all++; if (w.items.find((x) => x.id === h.id)!.pick) right++; assert.ok(h.at[2] < 600); } } assert.ok(all > 0 && right === all);
  assert.equal(pick(w, eye, [5000, 0, 0]), null); const before = pick(w, eye, centreOf(w.items.find((x) => x.name === 'Housing')!))!; w.set('cut', 1); run(w); const after = pick(w, eye, centreOf(w.items.find((x) => x.name === 'Housing')!))!; assert.notEqual(before.id, after.id);
});
test('an imported model comes apart without collisions', async () => {
  const f = read('../assets/models/pulley.glb'), asm = await loadAssembly([{ name: 'pulley.glb', data: f.buffer.slice(f.byteOffset, f.byteOffset + f.length) as ArrayBuffer }]); assert.equal(asm.parts.length, 18);
  const w = imported(asm, 'pulley.glb'); w.resize(size); assert.equal(w.basis, 'radial');
  const C = prepare(asm), plan = teardown(C); assert.equal(realCollisions(plan, verifyPlan(asm.parts, plan, C.tol.fit)).length, 0);
  assert.ok(improve(w, { ext: C.info.map((i) => ({ min: i.min, max: i.max })), plan, checked: true })); assert.equal(w.basis, 'planned'); await assert.rejects(loadAssembly([{ name: 'x.glb', data: new ArrayBuffer(900) }]));
});
test('the air sees the true size of a solid', () => {
  const n = { nx: 40, ny: 40, nz: 40 }, v = voxelise(sphere(12, 0, 0, 0, 40), compose([20, 20, 20], qIdentity(), 1, new Float32Array(16)), [0, 0, 0], 1, n), vol = 4 / 3 * Math.PI * 12 ** 3, area = Math.PI * 144;
  assert.ok(Math.abs(v.count / vol - 1) < 0.03, `volume ${v.count / vol}`); assert.ok(Math.abs(v.frontal / area - 1) < 0.04, `area ${v.frontal / area}`);
  const w = new TunnelWorld(); w.resize(size); w.act!({ op: 'use', model: 'car' } as any); run(w, 0.2); assert.equal(w.items[0].name, 'Car'); void qAxis;
});
test('recordings are valid 16 kHz mono sound files', () => { const b = new DataView(wav([new Float32Array([0, 1, -1, 2])], 4)); assert.equal(b.byteLength, 52); assert.equal(b.getUint32(24, true), 16000); assert.equal(b.getInt16(46, true), 32767); assert.equal(b.getInt16(50, true), 32767); });

const PORT = 4699, server = spawn(process.execPath, [new URL('../src/server/server.ts', import.meta.url).pathname.replace(/%20/g, ' ')], { env: { ...process.env, PORT: String(PORT), HOLODECK_AI: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] }), up = new Promise<void>((ok, no) => { server.stdout.once('data', () => ok()); server.once('exit', (c) => no(new Error(`server stopped with ${c}`))); });
after(() => { server.kill(); });
const at = `http://127.0.0.1:${PORT}`;
test('the server gives out the app and nothing else', async () => {
  await up; const js = await fetch(`${at}/src/app/main.ts`); assert.equal(js.status, 200); assert.match(js.headers.get('content-type')!, /javascript/); assert.ok(!/interface Grab/.test(await js.text()), 'types were not removed');
  for (const p of ['/package.json', '/src/server/ai.ts', '/native/sense.swift', '/..%2f..%2fpackage.json', '/src/app/..%2fserver/ai.ts', '/%2e%2e/%2e%2e/etc/passwd', '/.build/holodeck-sense']) assert.equal((await fetch(at + p)).status, 404, p);
});
test('other web pages cannot reach the camera, speech or language endpoints', async () => {
  await up; for (const p of ['frame?w=2&h=2', 'speech', 'interpret']) assert.equal((await fetch(`${at}/api/${p}`, { method: 'POST', body: '{}', headers: { origin: 'https://example.com' } })).status, 403);
  assert.equal((await fetch(`${at}/api/frame?w=99999&h=2`, { method: 'POST', body: 'x' })).status, process.platform === 'darwin' ? 400 : 501); assert.equal((await fetch(`${at}/api/interpret`)).status, 405);
  const off = await (await fetch(`${at}/api/interpret`, { method: 'POST', body: JSON.stringify({ text: 'x' }) })).json(); assert.ok(off.error);
});
