import type { World } from '../scene/types.ts';
import { MODELS, OPS, opsFor, toHex, WHERE, WORLDS, type RawOp } from './ops.ts';
import { find } from './resolve.ts';

/** A checked operation. Names have become ids, numbers are in range, and the scene can carry it out. */
export interface Op { op: string; parts?: number[]; param?: string; value?: number; on?: boolean; axis?: 'x' | 'y' | 'z'; degrees?: number; text?: string; world?: string; model?: string; kind?: string; where?: string; near?: number; color?: string; walls?: boolean }
export type Checked = { ok: true; op: Op } | { ok: false; why: string };
const no = (why: string): Checked => ({ ok: false, why });
const listed = (a: string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} or ${a.at(-1)}`);

export function validate(raw: unknown, w: World, has: { model: boolean }, kinds: string[]): Checked {
  if (!raw || typeof raw !== 'object') return no('That was not an operation.');
  const r = raw as RawOp, spec = Object.hasOwn(OPS, String(r.op)) ? OPS[r.op] : undefined;
  if (!spec) return no(`There is no operation called "${String(r.op).slice(0, 30)}". Use ${listed(opsFor(w.id).map(([k]) => k))}.`);
  if (spec.worlds && !spec.worlds.includes(w.id)) return no(`"${r.op}" does not work in this scene.`);
  for (const k of spec.needs ?? []) if (r[k] === undefined || r[k] === null || (Array.isArray(r[k]) && !(r[k] as unknown[]).length)) return no(`"${r.op}" needs "${k}".`);
  const o: Op = { op: r.op }, num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  if (spec.fields.includes('target') && r.target !== undefined) {
    if (!Array.isArray(r.target) || r.target.length > 40 || !r.target.every((t) => typeof t === 'string' && t.length < 80)) return no('"target" must be a list of names.');
    if (r.op === 'paint' && r.target.every((t) => /^(the )?walls?$/i.test(t.trim()))) o.walls = true; else {
      const ids = new Set<number>();
      for (const t of r.target) { const f = find(t, w.items); if (!f.ids.length) return no(`I can't find "${t}" here.${f.like.length ? ` Did you mean ${listed(f.like)}?` : ''}`); f.ids.forEach((i) => ids.add(i)); }
      if (r.target.length) o.parts = [...ids];
    }
  }
  switch (r.op) {
    case 'go':
      if (!WORLDS.includes(r.world as any)) return no(`Scenes are ${listed([...WORLDS])}.`);
      if (r.world === 'model' && !has.model) return no('Open a 3D file first, then ask for your model.'); o.world = r.world; break;
    case 'set': {
      const p = w.params.find((x) => x.key === r.param) ?? w.params.find((x) => x.words.includes(String(r.param).toLowerCase()) || x.label.toLowerCase() === String(r.param).toLowerCase());
      if (!p) return no(`This scene has no dial called "${String(r.param).slice(0, 30)}". It has ${listed(w.params.map((x) => x.key))}.`);
      if (num(r.value) === num(r.delta)) return no('Give either a value or a delta, as a number.');
      const v = num(r.value) ? r.value : p.value + r.delta!;
      if (num(r.value) && (v < p.min - 1e-9 || v > p.max + 1e-9)) return no(`${p.label} goes from ${p.show(p.min)} to ${p.show(p.max)}. ${v} is outside that (range ${p.min} to ${p.max}).`);
      o.param = p.key; o.value = Math.min(p.max, Math.max(p.min, p.step >= p.max - p.min ? Math.round(v) : v)); break;
    }
    case 'run': case 'lamps': if (typeof r.on !== 'boolean') return no('"on" must be true or false.'); o.on = r.on; break;
    case 'turn':
      if (!['x', 'y', 'z'].includes(r.axis!) || !num(r.degrees) || Math.abs(r.degrees) > 720) return no('Turn needs axis x, y or z and up to 720 degrees.');
      if (w.id === 'targets') return no('The targets always face you.'); if (w.id === 'room' && !o.parts?.length && w.inspected === null) return no('Say which piece of furniture to turn.'); o.axis = r.axis as 'x'; o.degrees = r.degrees; break;
    case 'inspect': if (o.parts!.length > 1) o.parts = [o.parts!.find((i) => !w.items.find((x) => x.id === i)?.hidden) ?? o.parts![0]]; break;
    case 'annotate': if (r.text !== undefined) { if (typeof r.text !== 'string') return no('"text" must be a sentence.'); o.text = r.text.replace(/\s+/g, ' ').trim().slice(0, 220) || undefined; } break;
    case 'use': if (!MODELS.includes(r.model as any)) return no(`Models are ${listed([...MODELS])}.`); o.model = r.model; break;
    case 'add': { const k = kinds.find((x) => x === String(r.kind).toLowerCase()); if (!k) return no(`I can add ${listed(kinds)}.`); o.kind = k; break; }
    case 'paint': { const c = toHex(String(r.color)); if (!c) return no('I don\'t know that colour. Try a plain name such as teal, or six hex digits.'); o.color = c; break; }
  }
  if (r.where !== undefined && spec.fields.includes('where')) { if (!WHERE.includes(r.where as any)) return no(`"where" is ${listed([...WHERE])}.`); o.where = r.where; }
  if (r.near !== undefined && r.near !== null && spec.fields.includes('near')) { const f = find(String(r.near), w.items); if (!f.ids.length) return no(`I can't find "${r.near}" here.`); o.near = f.ids[0]; if (!o.where) o.where = 'beside'; }
  if (r.op === 'place' && o.parts!.length > 1) o.parts = [o.parts![0]];
  if (r.op === 'place' && o.near === o.parts![0]) return no('A thing cannot be placed next to itself.');
  return { ok: true, op: o };
}
