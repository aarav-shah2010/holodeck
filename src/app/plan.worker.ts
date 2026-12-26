import { prepare } from '../geometry/index.ts';
import { teardown } from '../geometry/planner.ts';
import { realCollisions, verifyPlan } from '../geometry/verify.ts';
import type { Assembly } from '../geometry/types.ts';

/** Works out how an imported model comes apart, away from the thread that draws. */
addEventListener('message', (e: MessageEvent<Assembly>) => {
  try {
    const C = prepare(e.data), plan = teardown(C), hits = realCollisions(plan, verifyPlan(e.data.parts, plan, C.tol.fit));
    postMessage({ ext: C.info.map((i) => ({ min: i.min, max: i.max })), plan, checked: hits.length === 0 });
  } catch (err) { postMessage({ error: (err as Error).message }); }
});
