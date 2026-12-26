import { MODELS, OPS, WHERE, WORLDS } from './ops.ts';

/** What a language model is told, and the exact shape its answer must take. */
export function schema(ops: string[], kinds: string[] = [], dials: string[] = []) {
  const str = { type: 'string' }, num = { type: 'number' }, one = (e: readonly string[]) => (e.length ? { type: 'string', enum: [...e] } : str);
  const type: Record<string, object> = { target: { type: 'array', items: str }, param: one(dials), value: num, delta: num, on: { type: 'boolean' }, axis: one(['x', 'y', 'z']), degrees: num, text: str, world: one(WORLDS), model: one(MODELS), kind: one(kinds), where: one(WHERE), near: str, color: str };
  // One shape per operation, so that a field it needs cannot be left out.
  const shape = (op: string, fields: string[], needs: string[]) => ({ type: 'object', additionalProperties: false, required: ['op', ...needs], properties: { op: { type: 'string', enum: [op] }, ...Object.fromEntries(fields.map((f) => [f, type[f]])) } });
  const each = ops.filter((o) => Object.hasOwn(OPS, o)).flatMap((o) => (o === 'set' ? [shape(o, ['param', 'value'], ['param', 'value']), shape(o, ['param', 'delta'], ['param', 'delta'])] : [shape(o, OPS[o].fields, OPS[o].needs ?? [])]));
  return { type: 'object', additionalProperties: false, required: ['ops', 'say'], properties: { ops: { type: 'array', items: { anyOf: each } }, say: str } };
}
export interface Request { text: string; scene: any; talk?: { role: string; text: string }[]; errors?: string[]; before?: unknown }
export function brief(r: Request): { system: string; user: string } {
  const s = r.scene, ops = Object.entries(OPS).filter(([k]) => s.ops.includes(k));
  const system = `You control a 3D scene that a person is looking at. Turn their request into operations and one or two short spoken sentences.

Operations (use only these, with only these fields):
${ops.map(([k, o]) => `- ${k}${o.fields.length ? ` {${o.fields.join(', ')}}` : ''}: ${o.say}`).join('\n')}

Rules:
- "target" is a list of names from the list of things. A family name such as "Planet gear" covers all of them. "Planet gear 2" is one of them.
- "param" is a dial key. "value" must be inside its range.
- If they only ask a question, use no operations, or ones that help show the answer (inspect, isolate, annotate).
- Base facts only on the scene description. If it does not say, and it is not common knowledge, say that you don't know.
- Prefer a dial over "turn" when a dial does what they ask.
- In "say", give no dates or figures except ones in your operations.
- Never claim you did something that is not in "ops". If the request cannot be done with these operations, use none and say so.
- "say" is plain spoken English, no markdown, at most 40 words.`;
  const user = `Scene: ${s.title}${s.running ? ', running' : ''}
Dials: ${s.dials.map((d: any) => `${d.key} "${d.label}" from ${d.min} to ${d.max}, now ${d.now} (${d.reads})${d.key === 'day' ? ', the day of the year: 15 is mid January, 196 mid July, 355 late December' : ''}`).join('; ')}
Things: ${s.things.join(', ')}
${s.hidden.length ? `Hidden: ${s.hidden.join(', ')}\n` : ''}${s.inspecting ? `Being inspected: ${s.inspecting}\n` : ''}${s.kinds ? `Furniture that can be added: ${s.kinds.join(', ')}\n` : ''}Facts: ${s.facts.join('; ')}
Known about things: ${Object.entries(s.about ?? {}).map(([k, v]) => `${k}: ${v}`).join(' ')}
${r.talk?.length ? `Earlier:\n${r.talk.map((t) => `${t.role === 'user' ? 'Person' : 'You'}: ${t.text}`).join('\n')}\n` : ''}${r.errors?.length ? `Your last answer was ${JSON.stringify(r.before)} and was refused: ${r.errors.join(' ')} Correct it.\n` : ''}
Request: ${r.text}`;
  return { system, user };
}
