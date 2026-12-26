import type { World } from '../scene/types.ts';
import { RATIO, TEETH } from '../scene/gearbox.ts';
import type { RawOp } from './ops.ts';

/** Answers written and checked by hand, with live values from the scene. Used before any language model. */
export interface Topic { world?: string; ask: RegExp; say(w: World): string; show?: RawOp[] }
const fact = (w: World, l: string) => w.facts().find((f) => f.label === l)?.value ?? '';
export const TOPICS: Topic[] = [
  { world: 'gearbox', ask: /gear ratio|how does (the |this )?(gear|it|this) ?(box|work|ing)?|reduction|planetary|why.*(slow|torque)|how.*work/, show: [{ op: 'isolate', target: ['sun gear', 'planet gears', 'ring gear', 'planet carrier'] }], say: () => `The motor turns the small sun gear in the middle, with ${TEETH.sun} teeth. The ring outside has ${TEETH.ring} teeth and cannot move, so the planets are forced to roll round it and carry the output with them. One turn of the output takes 1 + ${TEETH.ring}/${TEETH.sun} = ${RATIO} turns of the motor.` },
  { world: 'gearbox', ask: /(how|order|safe).*(come|take|taken|came).*apart|collision|disassembl/, say: (w) => `The order was worked out from the shapes alone. Each part was moved along its exit path and checked against everything still in place. It comes apart in ${fact(w, 'Takes apart in')}.` },
  { world: 'gearbox', ask: /how (big|large)|what size|actual size|real size|scale/, say: (w) => `It is shown at ${fact(w, 'Shown at')}. The squares on the mat are 10 mm.` },
  { world: 'tunnel', ask: /drag/, say: (w) => `Mostly from the wake. Air cannot follow the back of the shape, so it leaves a region of slow, low-pressure air behind it (blue in the smoke) that pulls backwards. The simulated drag coefficient right now is ${fact(w, 'Drag coefficient')}.` },
  { world: 'tunnel', ask: /stall|break(s|ing)? away|separat/, say: () => 'Past a certain angle the air on top cannot turn sharply enough to follow the surface. It breaks away and leaves swirling air behind. That is a stall. Raise the angle past about 20 degrees to see the smoke let go.' },
  { world: 'tunnel', ask: /lift|how does (a|the) wing|fly/, say: (w) => `The wing turns the air downwards, and the air pushes back up. Smoke crowds together and speeds up over the top (amber) and slows underneath. The simulated lift coefficient right now is ${fact(w, 'Lift coefficient')}.` },
  { world: 'tunnel', ask: /real|accura|simulat|reynolds|how does (this|it) work|what is this/, say: (w) => `The air is computed, not drawn: ${fact(w, 'Air cells')} small cells exchange momentum many times a second. It behaves like slow air round a small model (Reynolds number ${fact(w, 'Reynolds number')}), not like a full-size plane, so trust the shapes and trends more than the exact numbers.` },
  { world: 'room', ask: /(where|how).*sun|sunlight|real light|day ?light|how does the light/, say: (w) => `The sun is placed from the date, the time and a latitude of 48 degrees north, and is now ${fact(w, 'Sun')}. The windows face west, so direct light arrives in the afternoon. Light bounces off the walls and floor as you see it.` },
  { world: 'room', ask: /walk|gap|space|fit|clear(ance)?/, say: (w) => { const g = fact(w, 'Narrowest way through'); return g ? `The narrowest way through is ${g}. People usually want about 60 cm to walk comfortably.` : 'There is nothing standing close enough to get in the way.'; } },
  { ask: /how does (this|the) (window|effect|display|screen|3d) work|why does it look (3d|deep|real)|how do you do this|head track/, say: () => 'The picture is redrawn for where your eyes are. The scene is placed behind the glass in real millimetres, and each point is drawn where a straight line from your eyes to it crosses the screen. Move your head and near things shift against far ones, as they do at a real window.' },
];
export const topic = (text: string, w: World) => TOPICS.find((t) => (!t.world || t.world === w.id) && t.ask.test(text.toLowerCase()));

export interface Stop { say: string; ops: RawOp[]; eye?: [number, number, number]; hold: number }
export const TOURS: Record<string, Stop[]> = {
  gearbox: [
    { say: 'This is a robot joint: a motor, a gearbox and a bearing in one, with 82 parts.', ops: [{ op: 'reset' }], eye: [-130, 60, 560], hold: 5 },
    { say: 'Cut open, you can see the motor on one side and the gears on the other, running.', ops: [{ op: 'set', param: 'cut', value: 1 }], eye: [110, 90, 520], hold: 7 },
    { say: 'It comes apart in an order worked out from the shapes, so that nothing passes through anything else.', ops: [{ op: 'set', param: 'cut', value: 0 }, { op: 'set', param: 'apart', value: 1 }], eye: [-150, 120, 540], hold: 8 },
    { say: `Four planet gears share the load. Each output turn takes ${RATIO} turns of the motor.`, ops: [{ op: 'inspect', target: ['planet gear 1'] }], eye: [60, 40, 520], hold: 6 },
    { say: 'And back together.', ops: [{ op: 'reset' }], eye: [0, 30, 600], hold: 4 },
  ],
  tunnel: [
    { say: 'Smoke enters on the left. The air is computed live, in three dimensions.', ops: [{ op: 'reset' }], eye: [-140, 50, 560], hold: 7 },
    { say: 'Tilt the wing further and the air can no longer follow the top. It breaks away.', ops: [{ op: 'set', param: 'angle', value: 32 }], eye: [90, 80, 520], hold: 10 },
    { say: 'A ball leaves a broad, unsteady wake.', ops: [{ op: 'use', model: 'ball' }], eye: [140, 30, 540], hold: 10 },
    { say: 'And a small car, whose drag comes mostly from behind.', ops: [{ op: 'use', model: 'car' }], eye: [-60, 110, 520], hold: 9 },
  ],
  room: [
    { say: 'A living room, cut open at the glass like an architect\'s model.', ops: [{ op: 'reset' }], eye: [-140, 60, 540], hold: 6 },
    { say: 'The sun follows the real sky. This is an evening in April.', ops: [{ op: 'set', param: 'time', value: 18.1 }], eye: [130, 40, 540], hold: 7 },
    { say: 'After dark, the lamps take over.', ops: [{ op: 'set', param: 'time', value: 21.5 }], eye: [80, -30, 520], hold: 7 },
    { say: 'At life size, the screen becomes a window in the wall of the room.', ops: [{ op: 'set', param: 'time', value: 16.5 }, { op: 'set', param: 'scale', value: 1 }], eye: [-120, 30, 480], hold: 8 },
    { say: 'Back to the model.', ops: [{ op: 'reset' }], eye: [0, 30, 600], hold: 4 },
  ],
  targets: [{ say: 'Every target hangs at a different depth. Two of them stand in front of the glass.', ops: [{ op: 'reset' }], eye: [-160, 60, 560], hold: 6 }, { say: 'Move sideways, and near ones slide across far ones.', ops: [{ op: 'set', param: 'reach', value: 1.4 }], eye: [170, 30, 520], hold: 7 }],
  model: [{ say: 'Your model, taken apart.', ops: [{ op: 'set', param: 'apart', value: 1 }], eye: [-140, 80, 560], hold: 7 }, { say: 'And cut open.', ops: [{ op: 'reset' }, { op: 'set', param: 'cut', value: 1 }], eye: [120, 60, 540], hold: 7 }],
};
