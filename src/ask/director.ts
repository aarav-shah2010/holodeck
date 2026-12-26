import type { World } from '../scene/types.ts';
import { CATALOGUE, KINDS } from '../scene/furniture.ts';
import type { RoomWorld } from '../scene/room.ts';
import type { AssemblyWorld } from '../scene/assembly.ts';
import { parse } from './grammar.ts';
import { opsFor, type RawOp } from './ops.ts';
import { families } from './resolve.ts';
import { topic, TOURS, type Stop } from './topics.ts';
import { validate, type Op } from './validate.ts';

export type Source = 'built in' | 'computed' | 'AI';
export interface Note { part: number; title: string; text?: string; from: Source }
export interface Reply { text: string; from: Source; ok: boolean; /** Computed account of what changed. */ did?: string; /** What was understood, for the log. */ ops?: Op[]; via?: 'grammar' | 'topic' | 'model' | 'none' }
export interface Host {
  world: World; model: boolean;
  go(id: string): Promise<string | null>;
  /** Asks the language model. Null when there is none. */
  think(body: unknown): Promise<{ say?: string; ops?: unknown[]; error?: string } | null>;
  adopt?(): string | null;
}
interface Past { world: string; snap: unknown; hidden: number[]; notes: Note[] }
export const KIND_WORDS: Record<string, string> = Object.fromEntries(KINDS.flatMap((k) => CATALOGUE[k]().also.map((a) => [a, k])));

/** Turns sentences into checked operations, carries them out, and can take each one back. */
export class Director {
  notes: Note[] = []; private past: Past[] = []; private talk: { role: 'user' | 'assistant'; text: string }[] = []; private h: Host; private first = new WeakMap<World, unknown>();
  /** Set while a tour runs. */
  tour: { stops: Stop[]; at: number; until: number } | null = null;
  constructor(h: Host) { this.h = h; }
  /** Call once for each world when it is first shown, so that "reset" has something to return to. */
  opened(w: World) { if (!this.first.has(w)) this.first.set(w, w.snapshot()); this.notes = []; }

  mark() {
    const w = this.h.world; this.past.push({ world: w.id, snap: w.snapshot(), hidden: w.items.filter((i) => i.hidden).map((i) => i.id), notes: this.notes.slice() });
    if (this.past.length > 60) this.past.shift();
  }
  get canUndo() { return this.past.length > 0; }
  async undo(): Promise<string | null> {
    const p = this.past.pop(); if (!p) return 'There is nothing to undo.';
    if (p.world !== this.h.world.id) { const e = await this.h.go(p.world); if (e) return e; }
    const w = this.h.world; w.revert(p.snap); for (const i of w.items) if (i.pick) i.hidden = p.hidden.includes(i.id); this.notes = p.notes; return null;
  }
  check(raw: unknown[]): { ops: Op[]; errors: string[] } {
    // Operations after a change of scene are checked when that scene is open.
    const ops: Op[] = [], errors: string[] = [], list: any[] = [];
    // "Add a desk, place the desk by the window" is one act: the desk has no id until it exists.
for (const r of raw.slice(0, 12) as any[]) {
      const said = Array.isArray(r?.target) && r.target.length === 1 ? String(r.target[0]).toLowerCase() : '', k = r?.op === 'place' && said ? list.findLastIndex((b) => b?.op === 'add' && b.kind && said.includes(String(b.kind).toLowerCase())) : -1;
      if (k >= 0) list[k] = { ...list[k], where: r.where ?? list[k].where, ...(r.near ? { near: r.near } : {}) }; else list.push(r);
    }
    const cut = list.findIndex((r: any) => r?.op === 'go');
    for (const r of cut < 0 ? list : list.slice(0, cut + 1)) { const v = validate(r, this.h.world, { model: this.h.model }, KINDS); if (v.ok) ops.push(v.op); else errors.push(v.why); }
    return { ops, errors };
  }
  /** All or nothing for checks. Returns the first problem met while carrying things out. */
  async run(raw: unknown[], keep = true): Promise<{ error: string | null; ops: Op[] }> {
    const { ops, errors } = this.check(raw); if (errors.length) return { error: errors[0], ops: [] };
    if (keep && ops.length && ops[0].op !== 'undo' && ops[0].op !== 'tour') this.mark();
    for (const o of ops) {
      const e = await this.one(o); if (e) { if (keep && this.past.length && !/lamps are on/.test(e)) await this.undo(); return { error: e, ops }; }
      if (o.op === 'go') { const rest = raw.slice(raw.findIndex((r: any) => r?.op === 'go') + 1); if (rest.length) { const r = await this.run(rest, false); return { error: r.error, ops: ops.concat(r.ops) }; } }
    }
    return { error: null, ops };
  }
  private async one(o: Op): Promise<string | null> {
    const w = this.h.world, it = (id: number) => w.items.find((i) => i.id === id)!, picks = w.items.filter((i) => i.pick);
    switch (o.op) {
      case 'go': return w.id === o.world ? null : this.h.go(o.world!);
      case 'set': w.set(o.param!, o.value!); return null;
      case 'run': w.running = o.on!; return null;
      case 'show': for (const i of o.parts ? o.parts.map(it) : picks) i.hidden = false; return null;
      case 'hide': if (o.parts!.length === picks.length) return 'That would hide everything.'; for (const i of o.parts!) it(i).hidden = true; if (w.inspected !== null && o.parts!.includes(w.inspected)) w.inspect(null); this.notes = this.notes.filter((n) => !o.parts!.includes(n.part)); return null;
      case 'isolate': w.inspect(null); for (const i of picks) i.hidden = !o.parts!.includes(i.id); this.notes = this.notes.filter((n) => o.parts!.includes(n.part)); return null;
      case 'inspect': it(o.parts![0]).hidden = false; w.inspect(o.parts![0]); return null;
      case 'restore': if (o.parts) w.restore(o.parts); else { w.inspect(null); w.restore(); } return null;
      case 'reset': { const s = this.first.get(w); if (s) w.revert(s); w.restore(); for (const i of picks) i.hidden = false; if (s) w.revert(s); this.notes = []; return null; }
      case 'annotate': { const ids = o.parts!.slice(0, 24); for (const i of ids) { const p = it(i); p.hidden = false; this.notes = this.notes.filter((n) => n.part !== i); this.notes.push({ part: i, title: p.name, text: ids.length <= 3 ? o.text ?? p.about : undefined, from: o.text ? 'AI' : 'built in' }); } return null; }
      case 'clear_notes': this.notes = []; return null;
      case 'explain': return null;
      case 'turn': if (o.parts?.length && w.id === 'room') { (w as RoomWorld).turn('y', o.degrees!, o.parts[0]); return null; } w.turn(o.axis!, o.degrees!); return null;
      case 'undo': return this.undo();
      case 'tour': this.startTour(); return null;
      case 'use': if (o.model === 'imported') { const e = this.h.adopt?.(); if (e) return e; } return w.act!({ op: 'use', model: o.model });
      case 'place': return w.act!({ op: 'place', part: o.parts![0], where: o.where, near: o.near });
      case 'add': return w.act!({ op: 'add', kind: o.kind, where: o.where, near: o.near });
      case 'remove': return w.act!({ op: 'remove', parts: o.parts });
      case 'paint': if (o.walls) return w.act!({ op: 'paint', part: 'walls', color: o.color }); for (const p of o.parts!) { const e = w.act!({ op: 'paint', part: p, color: o.color }); if (e) return e; } return null;
      case 'lamps': return w.act!({ op: 'lamps', on: o.on });
    }
    return `"${o.op}" is not carried out by this scene.`;
  }
  /** What really changed, computed. Shown beside a sentence written by a language model, which may describe it loosely. */
  did(ops: Op[]): string {
    const n = (o: Op) => { const a = [...new Set((o.parts ?? []).map((i) => this.h.world.items.find((x) => x.id === i)?.name.replace(/ \d+$/, '').toLowerCase()).filter(Boolean))]; return a.length > 3 ? `${o.parts!.length} parts` : a.join(', '); };
    return ops.flatMap((o) => o.op === 'isolate' ? `Showing only: ${n(o)}.` : o.op === 'annotate' ? `Labelled: ${n(o)}.` : o.op === 'inspect' ? `Closer look: ${n(o)}.` : o.op === 'explain' ? [] : this.tell([o])).join(' ').slice(0, 300);
  }
  /** A short, literal account of what was done, for when nobody else has written one. */
  tell(ops: Op[]): string {
    const w = this.h.world, name = (ids: number[]) => { const n = [...new Set(ids.map((i) => w.items.find((x) => x.id === i)?.name.replace(/ \d+$/, '').toLowerCase()).filter(Boolean))]; return n.length > 3 ? `${ids.length} parts` : n.map((x) => `the ${x}`).join(' and '); };
    const last = ops.filter((o) => o.op !== 'annotate' || ops.length === 1).at(-1); if (!last) return 'Done.';
    switch (last.op) {
      case 'go': return w.hint; case 'set': { if (last.param === 'apart' && ops.some((o) => o.op === 'restore')) return 'Back together.'; if (last.param === 'apart' && last.value === 1) return w.facts().some((f) => f.label === 'Takes apart in') ? 'Taken apart, in the order the parts really come off.' : 'Spread out from the centre.'; const p = w.params.find((x) => x.key === last.param); return p ? `${p.label}: ${/\d/.test(p.show(last.value!)) ? p.show(last.value!) : p.show(last.value!).toLowerCase()}.` : 'Done.'; }
      case 'inspect': case 'explain': { const i = w.items.find((x) => x.id === last.parts![0]); return i?.about || `This is the ${i?.name.toLowerCase()}.`; }
      case 'isolate': { const i = w.items.find((x) => x.id === last.parts![0]); return (ops.some((o) => o.op === 'annotate') && i?.about) || `Showing only ${name(last.parts!)}.`; }
      case 'hide': return `Hid ${name(last.parts!)}. Say "show everything" to bring it back.`; case 'show': return 'Everything is visible again.'; case 'run': return last.on ? 'Running.' : 'Stopped.';
      case 'restore': case 'reset': return 'Back where it was.'; case 'undo': return 'Taken back.'; case 'annotate': return last.parts!.length === 1 ? w.items.find((x) => x.id === last.parts![0])?.about || 'Labelled.' : `Labelled ${last.parts!.length} parts.`;
      case 'use': return w.items[0].about ?? 'Done.'; case 'add': { const i = w.items.find((x) => x.id === (w as RoomWorld).added); return i ? `Added a ${last.kind}. ${i.about}` : 'Added.'; }
      case 'place': return `Moved ${name(last.parts!)} to the nearest spot where it fits.`; case 'remove': return 'Taken away.'; case 'paint': return 'Painted.'; case 'lamps': return last.on ? 'Lamps on.' : 'Lamps off.'; case 'turn': return 'Turned.'; case 'clear_notes': return 'Labels cleared.';
    }
    return 'Done.';
  }
  scene() {
    const w = this.h.world, hidden = w.items.filter((i) => i.pick && i.hidden);
    return {
      id: w.id, title: w.title, running: w.running, dials: w.params.map((p) => ({ key: p.key, label: p.label, min: p.min, max: p.max, now: Math.round(p.value * 100) / 100, reads: p.show(p.value) })),
      things: families(w.items).slice(0, 80).map((f) => (f.count > 1 ? `${f.name} (${f.count})` : f.name)), hidden: families(hidden).map((f) => f.name), inspecting: w.inspected === null ? null : w.items.find((i) => i.id === w.inspected)?.name ?? null,
      facts: w.facts().map((f) => `${f.label}: ${f.value}`), about: Object.fromEntries(families(w.items).slice(0, 80).map((f) => [f.name, w.items.find((i) => i.name.startsWith(f.name))?.about]).filter(([, a]) => a)), ops: opsFor(w.id).map(([k]) => k), kinds: w.id === 'room' ? KINDS : undefined, model: this.h.model,
    };
  }
  async ask(text: string): Promise<Reply> {
    text = text.trim().slice(0, 500); if (!text) return { text: '', from: 'built in', ok: false, via: 'none' };
    const w = this.h.world, done = (r: Reply) => { this.talk.push({ role: 'user', text }, { role: 'assistant', text: r.text }); this.talk = this.talk.slice(-8); return r; };
    const question = /^(how|why|where|what|which|is|are|does|do|can)\b/i.test(text), t = question && !/\band (can|could|please|then|also|make|turn|show|set)\b/i.test(text) ? topic(text, w) : undefined, known = parse(text, { world: w, kinds: KINDS, kindWords: KIND_WORDS });
    if (known?.length) {
      const r = await this.run(known); if (r.error) return done({ text: r.error, from: 'built in', ok: false, ops: r.ops, via: 'grammar' });
      if (r.ops[0]?.op === 'tour') return done({ text: this.tour!.stops[0].say, from: 'built in', ok: true, ops: r.ops, via: 'grammar' });
      return done({ text: this.tell(r.ops), from: 'built in', ok: true, ops: r.ops, via: 'grammar' });
    }
    if (t) { if (t.show) await this.run(t.show); return done({ text: t.say(this.h.world), from: 'built in', ok: true, via: 'topic' }); }
    let errors: string[] = [], out: Awaited<ReturnType<Host['think']>> = null;
    for (let round = 0; round < 2; round++) {
      try { out = await this.h.think({ text, scene: this.scene(), talk: this.talk, errors, before: errors.length ? out : undefined }); } catch (e) { out = { error: (e as Error).message }; }
      if (this.h.world !== w) return { text: 'The scene changed before the answer came.', from: 'built in', ok: false, via: 'model' };
      if (!out || out.error) break;
      const c = this.check(out.ops ?? []); errors = c.errors;
      if (!errors.length) { const r = await this.run(out.ops ?? []); if (r.error) { errors = [r.error]; continue; } return done({ text: String(out.say ?? '').trim().slice(0, 600) || this.tell(r.ops), from: out.say ? 'AI' : 'built in', did: out.say ? this.did(r.ops) : '', ok: true, ops: r.ops, via: 'model' }); }
    }
    if (out && !out.error) return done({ text: errors[0] ?? 'That did not work.', from: 'built in', ok: false, via: 'model' });
    return done({ text: `${out?.error ? `${out.error} ` : ''}I didn't follow that. Try "${w.examples[0]}" or "${w.examples[1]}".`, from: 'built in', ok: false, via: 'none' });
  }

  startTour() { this.tour = { stops: TOURS[this.h.world.id] ?? TOURS.gearbox, at: -1, until: 0 }; }
  /** Moves a tour along. Returns the line to say when a new stop begins. */
  async step(now: number): Promise<Stop | null> {
    const t = this.tour; if (!t || now < t.until) return null; t.at++; if (t.at >= t.stops.length) { this.tour = null; return null; }
    const s = t.stops[t.at]; t.until = now + s.hold; await this.run(s.ops, t.at === 0); return s;
  }
}
export type { AssemblyWorld, RawOp };
