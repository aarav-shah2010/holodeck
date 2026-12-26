/**
 * The only things language can do to a scene. Whoever wrote the request, a person through the grammar or a language
 * model through /api/interpret, it arrives as `RawOp`s and passes `validate` before anything moves.
 */
export interface RawOp {
  op: string; target?: string[]; param?: string; value?: number; delta?: number; on?: boolean; axis?: string; degrees?: number;
  text?: string; world?: string; model?: string; kind?: string; where?: string; near?: string; color?: string;
}
export const WORLDS = ['gearbox', 'tunnel', 'room', 'targets', 'model'] as const;
export const MODELS = ['wing', 'ball', 'car', 'imported'] as const;
export const WHERE = ['left', 'right', 'behind', 'front', 'beside', 'window', 'back', 'corner', 'middle'] as const;

export interface OpSpec { say: string; needs?: (keyof RawOp)[]; worlds?: string[]; fields: (keyof RawOp)[] }
/** One entry per operation. The same table drives validation and the instructions given to a language model. */
export const OPS: Record<string, OpSpec> = {
  go: { say: 'open another scene', needs: ['world'], fields: ['world'] },
  set: { say: 'set a dial to `value`, or move it by `delta`, in the units of its range', needs: ['param'], fields: ['param', 'value', 'delta'] },
  run: { say: 'start (on true) or stop (on false) motion', needs: ['on'], fields: ['on'], worlds: ['gearbox', 'tunnel'] },
  show: { say: 'make hidden things visible again. No target means everything', fields: ['target'] },
  hide: { say: 'hide things', needs: ['target'], fields: ['target'] },
  isolate: { say: 'show only these things', needs: ['target'], fields: ['target'] },
  inspect: { say: 'bring one thing up to the glass for a close look', needs: ['target'], fields: ['target'] },
  restore: { say: 'put things back where they belong and stop inspecting. No target means everything', fields: ['target'] },
  reset: { say: 'return the whole scene to how it started', fields: [] },
  annotate: { say: 'label things. `text` is optional, one short factual sentence', needs: ['target'], fields: ['target', 'text'] },
  clear_notes: { say: 'remove all labels', fields: [] },
  explain: { say: 'tell the viewer about something, using what is already known about it', needs: ['target'], fields: ['target'] },
  turn: { say: 'rotate the object. axis y turns it left or right, x tips it towards or away, z rolls it', needs: ['axis', 'degrees'], fields: ['axis', 'degrees', 'target'] },
  undo: { say: 'take back the last change', fields: [] },
  tour: { say: 'give a guided tour of this scene', fields: [] },
  use: { say: 'put another model in the air stream', needs: ['model'], fields: ['model'], worlds: ['tunnel'] },
  place: { say: 'move furniture. `near` names another piece', needs: ['target', 'where'], fields: ['target', 'where', 'near'], worlds: ['room'] },
  add: { say: 'bring in new furniture', needs: ['kind'], fields: ['kind', 'where', 'near'], worlds: ['room'] },
  remove: { say: 'take furniture away', needs: ['target'], fields: ['target'], worlds: ['room'] },
  paint: { say: 'recolour furniture, or the walls with target ["walls"]. color is six hex digits', needs: ['target', 'color'], fields: ['target', 'color'], worlds: ['room'] },
  lamps: { say: 'switch the lamps on or off', needs: ['on'], fields: ['on'], worlds: ['room'] },
};
export const opsFor = (world: string) => Object.entries(OPS).filter(([, s]) => !s.worlds || s.worlds.includes(world));

export const COLORS: Record<string, string> = { red: 'b23a2e', green: '4f7a53', blue: '3a5f8a', navy: '26384f', teal: '2f7f7d', yellow: 'd9a93a', mustard: 'c9932f', orange: 'cf7434', pink: 'd59a9a', purple: '6f557f', black: '26282a', white: 'eeebe4', grey: '8b8d8c', gray: '8b8d8c', brown: '7a5638', beige: 'cdbfa5', cream: 'e6dcc6', terracotta: 'b9623f', sage: '93a68b', olive: '75763f', burgundy: '6b2a32', turquoise: '4aa3a0', 'light blue': '9dbdd0', 'dark blue': '26384f', 'dark green': '2e4d38', 'light green': 'a9c3a0', 'light grey': 'c4c5c2', 'dark grey': '4c4f50', charcoal: '3b3e40', gold: 'c69c45', silver: 'b9bdc0' };
export const toHex = (s: string): string | null => { const t = s.trim().toLowerCase().replace(/^#/, ''); return /^[0-9a-f]{6}$/.test(t) ? t : /^[0-9a-f]{3}$/.test(t) ? [...t].map((c) => c + c).join('') : COLORS[t] ?? null; };
