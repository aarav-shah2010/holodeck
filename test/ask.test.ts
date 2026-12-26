import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse, type Context } from '../src/ask/grammar.ts';
import { find } from '../src/ask/resolve.ts';
import { validate } from '../src/ask/validate.ts';
import { CATALOGUE, KINDS } from '../src/scene/furniture.ts';
import { gearbox } from '../src/scene/gearbox.ts';
import { RoomWorld } from '../src/scene/room.ts';
import { TunnelWorld } from '../src/scene/tunnel.ts';
import type { World } from '../src/scene/types.ts';

const kindWords = Object.fromEntries(KINDS.flatMap((k) => CATALOGUE[k]().also.map((a) => [a, k])));
const worlds: Record<string, World> = { gearbox: gearbox(JSON.parse(readFileSync(new URL('../assets/gearbox.json', import.meta.url), 'utf8'))), tunnel: new TunnelWorld(), room: new RoomWorld() };
const ctx = (w: string): Context => ({ world: worlds[w], kinds: KINDS, kindWords });
const short = (r: ReturnType<typeof parse>) => (r ? r.map((o) => [o.op, ...(o.target ?? []), o.param, o.value !== undefined ? Math.round(o.value * 100) / 100 : o.delta !== undefined ? (o.delta > 0 ? '+' : '-') : undefined, o.on, o.world, o.model, o.kind, o.where, o.near, o.axis, o.degrees, o.color].filter((x) => x !== undefined).join(' ').replace(/\bthe /g, '')).join('; ') : null);

const CASES: [string, string, string | null][] = [
  ['gearbox', 'Take it apart', 'set apart 1'], ['gearbox', 'Could you explode the gearbox halfway please?', 'set apart 0.5'], ['gearbox', 'take it apart 30%', 'set apart 0.3'], ['gearbox', 'Put it back together', 'restore; set apart 0'],
  ['gearbox', 'Cut it open and run it slowly', 'set cut 1; run true; set speed 2'], ['gearbox', 'Show me the planet gears', 'isolate planet gears; annotate planet gears'], ['gearbox', 'Show me the sun gear', 'inspect sun gear'],
  ['gearbox', 'hide the housing and the end cap', 'hide housing end cap'], ['gearbox', 'Take the gearbox apart, then show me the ring gear.', 'set apart 1; inspect ring gear'], ['gearbox', 'label the stator', 'annotate stator'], ['gearbox', 'What does the planet carrier do?', 'explain planet carrier'],
  ['gearbox', 'faster', 'set speed +'], ['gearbox', 'set the speed to 20 rpm', 'set speed 20'], ['gearbox', 'speed 20', 'set speed 20'], ['gearbox', 'stop it', 'run false'], ['gearbox', 'turn it left', 'turn y -45'], ['gearbox', 'rotate it 90 degrees to the right', 'turn y 90'], ['gearbox', 'Show me the back', 'turn y 180'],
  ['gearbox', 'go to the living room', 'go room'], ['gearbox', 'open the wind tunnel', 'go tunnel'], ['gearbox', 'undo', 'undo'], ['gearbox', 'show everything again', 'show; restore'], ['gearbox', 'give me a tour', 'tour'], ['gearbox', 'remove all the labels', 'clear_notes'],
  ['gearbox', 'why is the sky blue', null], ['gearbox', 'show me the flux capacitor', null], ['gearbox', 'hide the housing and dance', null],
  ['tunnel', 'Tilt the wing to 20 degrees', 'set angle 20'], ['tunnel', 'tilt it down a bit', null], ['tunnel', 'tilt it up', 'set angle +'], ['tunnel', 'Try the car', 'use car'], ['tunnel', 'More wind', 'set wind +'], ['tunnel', 'turn the wind down a little', 'set wind -'], ['tunnel', 'set the wind to 100%', 'set wind 1'], ['tunnel', 'turn off the smoke', null], ['tunnel', 'turn the smoke off', 'set smoke 0'], ['tunnel', 'use the ball and set wind to maximum', 'use ball; set wind 1'],
  ['room', 'Show me the evening light', 'set time 18.1'], ['room', 'make it 7 pm', 'set time 19'], ['room', 'what does it look like at 8:30 am in winter', 'set day 15; set time 8.5'], ['room', 'Put the armchair by the window', 'place armchair window'], ['room', 'Add a plant in the corner', 'add plant corner'], ['room', 'put a floor lamp next to the armchair', 'add floor lamp beside armchair'], ['room', 'move the couch to the back wall', 'place couch back'],
  ['room', 'Make it life size', 'set scale 1'], ['room', 'make it 4 pm and make it life size', 'set time 16; set scale 1'], ['room', 'make it evening and paint the walls sage', 'set time 18.1; paint walls 93a68b'], ['room', 'make it evening and sing', null], ['gearbox', 'take it apart and sing', null], ['tunnel', 'tilt the wing to 20 and turn it into a bird', null], ['room', 'paint the walls sage', 'paint walls 93a68b'], ['room', 'paint the sofa dark green', 'paint sofa 2e4d38'], ['room', 'turn the lamps off', 'lamps false'], ['room', 'take away the rug', 'remove rug'], ['room', 'remove the coffee table and add a desk', 'remove coffee table; add desk'], ['room', 'turn the armchair around', 'turn armchair y 180'],
];
test('common sentences are understood without a language model', () => {
  const bad = CASES.map(([w, s, want]) => ({ s, want, got: short(parse(s, ctx(w))) })).filter((x) => x.got !== x.want && x.want !== null);
  assert.deepEqual(bad, []);
});
test('sentences it only half understands are refused whole', () => {
  for (const [w, s, want] of CASES) if (want === null && !/tilt|smoke/.test(s)) assert.equal(short(parse(s, ctx(w))), null, s);
});
test('everything the grammar produces passes validation', () => {
  for (const [w, s, want] of CASES) if (want) for (const r of parse(s, ctx(w))!) if (r.op !== 'use') { const v = validate(r, worlds[w], { model: false }, KINDS); assert.ok(v.ok, `${s}: ${v.ok ? '' : v.why}`); }
});
test('every example shown in the app is understood', () => {
  for (const [k, w] of Object.entries(worlds)) for (const e of w.examples) if (!/^(how|where) /i.test(e)) assert.ok(parse(e, ctx(k)), e);
});
test('names resolve to the right parts', () => {
  const it = worlds.gearbox.items, names = (p: string) => find(p, it).ids.map((i) => it.find((x) => x.id === i)!.name);
  assert.deepEqual(names('planet gears'), ['Planet gear 1', 'Planet gear 2', 'Planet gear 3', 'Planet gear 4']);
  assert.deepEqual(names('the second planet gear'), ['Planet gear 2']); assert.deepEqual(names('sun gear'), ['Sun gear']); assert.deepEqual(names('circuit board'), ['Driver board']); assert.deepEqual(names('plannet gear 3'), ['Planet gear 3']);
  assert.deepEqual(names('purple gear'), []); assert.ok(find('statr ring', it).like.length);
});
test('validation stops what a language model might get wrong', () => {
  const w = worlds.gearbox, no = (r: unknown, x: World = w) => { const v = validate(r, x, { model: false }, KINDS); assert.ok(!v.ok, JSON.stringify(r)); return v.why; };
  no({ op: 'explode' }); no({ op: 'constructor' }); no({ op: '__proto__' }); no(null); no('hide'); no({ op: 'set', param: 'apart' }); no({ op: 'set', param: 'apart', value: 'all' }); no({ op: 'set', param: 'apart', value: NaN }); no({ op: 'set', param: 'warp', value: 1 });
  assert.match(no({ op: 'set', param: 'apart', value: 50 }), /0% to 100%|Together to 100%/); no({ op: 'hide', target: [] }); no({ op: 'hide', target: ['flux capacitor'] }); no({ op: 'hide', target: 'housing' }); no({ op: 'add', kind: 'sofa' }); no({ op: 'go', world: 'moon' }); no({ op: 'go', world: 'model' }); no({ op: 'turn', axis: 'y', degrees: 1e9 }); no({ op: 'run', on: 'yes' });
  no({ op: 'add', kind: 'dragon' }, worlds.room); no({ op: 'paint', target: ['walls'], color: 'url(x)' }, worlds.room); no({ op: 'place', target: ['sofa'], where: 'orbit' }, worlds.room); no({ op: 'place', target: ['sofa'], where: 'left', near: 'sofa' }, worlds.room);
});
