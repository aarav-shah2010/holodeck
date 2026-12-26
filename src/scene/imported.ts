import type { Assembly, Plan } from '../geometry/types.ts';
import { join } from '../geometry/cad.ts';
import { qAxis, qMul } from '../core/mat4.ts';
import { AssemblyWorld } from './assembly.ts';
import { fromPlan, radial, type Extent } from './explode.ts';
import { boundsOf } from './kit.ts';

export interface Planned { ext: Extent[]; plan: Plan; checked: boolean }
/** Your own model. It opens at once with parts spread from the centre, then `improve` brings the planned way. */
export function imported(asm: Assembly, file: string): AssemblyWorld {
  const ext = asm.parts.map((p) => { const b = boundsOf(p.mesh); return { min: b.min, max: b.max }; }), many = asm.parts.length > 1;
  const w = new AssemblyWorld(asm, {
    id: 'model', title: asm.name.replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase()), hint: `Your model, from ${file}. It stays on this computer.`,
    examples: many ? ['Take it apart', 'Cut it open', `Show me the ${asm.parts[0].name.toLowerCase()}`, 'Put it in the wind tunnel'] : ['Turn it around', 'Cut it open', 'Put it in the wind tunnel'],
    explosion: radial(ext), rest: qMul(qMul(qAxis([1, 0, 0], 0.28), qAxis([0, 1, 0], -0.6)), qAxis([1, 0, 0], -Math.PI / 2)), fit: true, known: /\.(glb|3mf)$/i.test(file),
  });
  return w;
}
export function improve(w: AssemblyWorld, p: Planned): boolean {
  if (!p.plan.complete || !p.checked || p.plan.steps.length < 1) return false;
  const size = Math.max(...p.ext.map((e) => Math.hypot(...[0, 1, 2].map((k) => e.max[k] - e.min[k]))));
  w.replan(fromPlan(p.ext, p.plan, size * 0.06)); return true;
}
/** All parts as one solid, for the wind tunnel, which wants y up. */
export const whole = (asm: Assembly) => { const m = join(...asm.parts.map((p) => [p.mesh, p.material] as [any, any])); const q = new Float32Array(m.positions.length); for (let i = 0; i < q.length; i += 3) { q[i] = m.positions[i]; q[i + 1] = m.positions[i + 2]; q[i + 2] = -m.positions[i + 1]; } return { ...m, positions: q }; };
