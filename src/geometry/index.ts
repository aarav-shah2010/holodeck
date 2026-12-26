import { analyse, orientOutward } from './classify.ts';
import { compile, defaultTolerance } from './blocking.ts';
import { candidateAxes } from './directions.ts';
import { planContext, type PlanContext } from './planner.ts';
import type { Assembly } from './types.ts';

/** Geometry in, answerable questions out. Single-threaded; the app spreads the same work over workers. */
export function prepare(asm: Assembly, progress?: (f: number) => void): PlanContext {
  const parts = asm.parts.map((p) => ({ ...p, mesh: orientOutward(p.mesh) }));
  const info = analyse(parts), tol = defaultTolerance(info);
  return planContext(parts, info, compile(parts, info, candidateAxes(parts, info), tol, progress), tol);
}
