/** Works out how the gearbox comes apart and checks it, so that the app starts without waiting for the planner. */
import { writeFileSync } from 'node:fs';
import { hubActuator } from '../src/scene/actuator.ts';
import { prepare } from '../src/geometry/index.ts';
import { teardown } from '../src/geometry/planner.ts';
import { realCollisions, verifyPlan } from '../src/geometry/verify.ts';

const a = hubActuator(), C = prepare(a), plan = teardown(C), hits = realCollisions(plan, verifyPlan(a.parts, plan, C.tol.fit));
if (hits.length || !plan.complete) { console.error('The plan does not hold:', hits); process.exit(1); }
const ext = C.info.map((i) => ({ min: i.min, max: i.max }));
writeFileSync(new URL('../assets/gearbox.json', import.meta.url), JSON.stringify({ parts: a.parts.length, ext, plan }, (_, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v)));
console.log(`assets/gearbox.json: ${a.parts.length} parts, ${plan.steps.length} steps, no collisions`);
