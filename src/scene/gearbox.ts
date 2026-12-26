import type { Plan } from '../geometry/types.ts';
import { qAxis, qMul } from '../core/mat4.ts';
import { hubActuator } from './actuator.ts';
import { AssemblyWorld, type Spin } from './assembly.ts';
import { fromPlan, type Extent } from './explode.ts';

export const TEETH = { sun: 18, planet: 18, ring: 54, planets: 4, pitch: 18 };
export const RATIO = 1 + TEETH.ring / TEETH.sun;
const TAU = Math.PI * 2;
/** Fixed ring, sun drives, carrier delivers. Angles follow from the tooth counts alone. */
export function gearSpin(name: string, turns: number): Spin | null {
  const out = turns * TAU, k = Number(/(\d+)$/.exec(name)?.[1] ?? 1) - 1;
  if (/^(Rotor|Magnet \d|Sun|Shaft circlip|Encoder magnet)/.test(name)) return { angle: out * RATIO };
  if (/^(Planet carrier|Planet pin|Output flange|Flange screw)/.test(name)) return { angle: out };
  if (/^Planet (gear|bushing)/.test(name)) { const a = k / TEETH.planets * TAU; return { angle: -out * TEETH.ring / TEETH.planet, c: [TEETH.pitch * Math.cos(a), TEETH.pitch * Math.sin(a)], orbit: out }; }
  return null;
}
export function gearbox(baked: { ext: Extent[]; plan: Plan }): AssemblyWorld {
  const asm = hubActuator();
  return new AssemblyWorld(asm, {
    id: 'gearbox', title: 'Robot joint', hint: 'An 82-part motor and planetary gearbox, shown at actual size where it fits.',
    examples: ['Take it apart', 'Cut it open and run it slowly', 'Show me the planet gears', 'How does the gear ratio work?'],
    explosion: fromPlan(baked.ext, baked.plan, 3), whole: /^(Rotor|Magnet|Sun|Planet|Shaft|Encoder magnet|.*screw)/i, rest: qMul(qAxis([1, 0, 0], 0.3), qAxis([0, 1, 0], 0.85)),
    drive: { label: 'Output speed', max: 60, value: 8, unit: 'rpm', spin: gearSpin, facts: (r) => [
      { label: 'Gear ratio', value: `${RATIO} to 1`, from: 'computed' }, { label: 'Motor', value: `${(r * RATIO).toFixed(r * RATIO < 10 ? 1 : 0)} rpm`, from: 'simulated' }, { label: 'Output', value: `${r.toFixed(r < 10 ? 1 : 0)} rpm`, from: 'simulated' }] },
    about: {
      'Sun gear': `The sun gear is fixed to the motor shaft. Its ${TEETH.sun} teeth drive all four planet gears at once.`,
      'Planet gear': `Four planet gears with ${TEETH.planet} teeth roll between the sun and the ring. Sharing the load between four lets the joint stay small.`,
      'Planet carrier': 'The carrier holds the planet pins. As the planets roll round the fixed ring, it turns with them and becomes the output.',
      'Ring gear': `The ring gear has ${TEETH.ring} internal teeth and is screwed to the housing, so it never turns.`,
      Stator: 'Twelve copper coils on a steel core. Current through them pushes the magnets round.', Rotor: 'The rotor carries fourteen magnets round the stator and turns the sun gear.', Magnet: 'One of fourteen magnets that the coils push against.',
      'Output flange': `The flange is where a robot arm bolts on. It turns once for every ${RATIO} turns of the motor, with about ${RATIO} times the torque.`,
      'Output bearing': 'This bearing carries the arm, so the gears see torque and little else.', 'Main bearing': 'The main bearing holds the shaft where it passes through the housing web.', 'Tail bearing': 'The tail bearing steadies the far end of the shaft.',
      'Driver board': 'The driver board switches current between the coils and reads the shaft angle from the magnet above it.', 'Encoder magnet': 'A small magnet on the end of the shaft. A sensor on the board reads its direction.',
      Housing: 'The housing joins motor and gears. A web across the middle keeps grease out of the windings.', 'Planet pin': 'Each pin is pressed into the carrier and is the axle for one planet gear.', 'Planet bushing': 'A bronze sleeve that lets the planet gear turn on its pin.',
      'Output cover': 'The cover closes the gear end and seats the output bearing.', 'End cap': 'The end cap protects the driver board.', 'Shaft circlip': 'A spring ring in a groove that stops the shaft sliding out of the tail bearing.',
    },
    also: { 'Output cover': ['cover', 'lid', 'blue cover'], 'Driver board': ['circuit board', 'pcb', 'electronics', 'controller', 'board'], Stator: ['coils', 'windings', 'copper'], Housing: ['case', 'casing', 'body'], 'Output flange': ['output', 'flange'], 'Planet carrier': ['carrier'], 'Ring gear': ['ring'], 'Sun gear': ['sun'], 'Planet gear': ['planets', 'planetary gears'], Rotor: ['motor', 'shaft'] },
  });
}
