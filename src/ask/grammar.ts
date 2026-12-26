import type { World } from '../scene/types.ts';
import { COLORS, toHex, type RawOp } from './ops.ts';
import { find } from './resolve.ts';

/**
 * Common requests, understood at once and without a language model. A sentence is accepted only when every part of it
 * is understood. Anything else returns null and goes to the model, if there is one.
 */
export interface Context { world: World; kinds: string[]; kindWords: Record<string, string> }

const tidy = (s: string) => s.toLowerCase().replace(/[’']/g, "'").replace(/\bdegrees?\b|°/g, ' degrees').replace(/%/g, ' percent').replace(/[?!.;]+(?=\s|$)/g, ' , ').replace(/\s+/g, ' ').trim()
  .replace(/^(,\s*)+|(\s*,)+$/g, '').replace(/^(ok(ay)?|hey|hi|so|well|now|then|holodeck|computer)[, ]+/, '')
  .replace(/^(please |can you |could you |would you |will you |i want to |i'd like to |i want you to |let's |let me |just |now |go ahead and )+/g, '').replace(/( please| for me| now| again| instead| too)+$/g, '').trim();

const AMOUNT: [RegExp, number][] = [[/\b(half ?way|half)\b/, 0.5], [/\b(completely|fully|all the way|entirely|right)\b/, 1], [/\b(a (little|bit|tad)( bit)?|slightly)\b/, 0.25], [/\bmost(ly)?( of the way)?\b/, 0.75]];
const amount = (s: string): number | null => { const p = /(\d+(?:\.\d+)?) percent/.exec(s); if (p) return Number(p[1]) / 100; for (const [r, v] of AMOUNT) if (r.test(s)) return v; return null; };
const NUMBERS: Record<string, number> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, 'forty five': 45, 'forty-five': 45, forty: 40, fifty: 50, sixty: 60, ninety: 90 };
const number = (s: string): number | null => { const m = /(minus |negative |-)?(\d+(?:\.\d+)?)/.exec(s); if (m) return Number(m[2]) * (m[1] ? -1 : 1); for (const [w, v] of Object.entries(NUMBERS).sort((a, b) => b[0].length - a[0].length)) if (new RegExp(`\\b${w}\\b`).test(s)) return (/minus|negative/.test(s) ? -1 : 1) * v; return null; };
const TIMES: [RegExp, number][] = [[/\bsun ?rise|dawn\b/, 6.2], [/\b(early )?morning\b/, 8.5], [/\bnoon|midday|lunch ?time\b/, 12], [/\bafternoon\b/, 15.6], [/\bsun ?set|dusk|golden hour\b/, 18.2], [/\bevening\b/, 18.1], [/\bnight( ?time)?|dark\b/, 22]];
const SEASONS: [RegExp, number][] = [[/\bwinter\b/, 15], [/\bspring\b/, 105], [/\bsummer\b/, 172], [/\bautumn|fall\b/, 288]];
const clock = (s: string): number | null => { const m = /\b(\d{1,2})(?:[:. ](\d{2}))? ?(a ?\.?m|p ?\.?m|o'clock)?\b/.exec(s); if (!m) return null; let h = Number(m[1]) + Number(m[2] ?? 0) / 60; if (/^p/.test(m[3] ?? '') && h < 12) h += 12; else if (/^a/.test(m[3] ?? '') && h >= 12) h -= 12; else if (!/^a/.test(m[3] ?? '') && h < 5) h += 12; return h <= 24 ? h : null; };
const is = (s: string, r: RegExp) => r.test(s);
const IT = "(?:it|this|that|them|everything|the (?:thing|model|object|machine|gear ?box|joint|motor|whole thing|assembly|wing|car|ball|wind|air|fan|tunnel))";

function clause(s: string, c: Context): RawOp[] | null {
  const w = c.world, id = w.id, has = (k: string) => w.params.some((p) => p.key === k), hit = (n: string) => find(n, w.items).ids.length > 0;
  let m: RegExpExecArray | null;
  const M = (r: RegExp) => (m = r.exec(s));
  if (!s) return [];
  if (is(s, /^(undo|undo (that|it|this)|go back|take (that|it) back|never ?mind|revert( that| it)?)$/)) return [{ op: 'undo' }];
  if (is(s, /^(reset|reset (it|everything|the (scene|view|room))|start (over|again)|back to normal|back to the start)$/)) return [{ op: 'reset' }];
  if (is(s, /^((give me|show me|start|take me on|do) )?(a |the )?(guided )?(tour|demo)( of .*)?$|^show me (around|what (you|this) can do)$|^what can (you|this|i) do$/)) return [{ op: 'tour' }];
  if (is(s, /^(clear|remove|hide|delete|take away) (all )?(the |all the )?(labels?|notes?|annotations?|text)$/)) return [{ op: 'clear_notes' }];

  // Scenes
  if (M(/^(?:go|switch|change|take me|move) (?:back )?(?:to )?(?:the )?(.+)$/) ?? M(/^(?:open|show me|show|load|start) (?:the )?(.+)$/)) {
    const g = m![1].replace(/ (scene|demo|room)$/, (x) => (x === ' room' ? x : ''));
    const W: [RegExp, string][] = [[/^(gear ?box|robot joint|joint|robot|actuator|machine)$/, 'gearbox'], [/^(wind ?tunnel|tunnel|air ?flow)$/, 'tunnel'], [/^(living room|room|interior|house|apartment|lounge)$/, 'room'], [/^(targets?|target room|test room)$/, 'targets'], [/^(my|your|imported|own) (model|file|own model|design)$/, 'model']];
    const t = W.find(([r]) => r.test(g)); if (t && !(t[1] === id && !/^(go|switch)/.test(s))) return [{ op: 'go', world: t[1] }];
  }
  // Putting in the tunnel from anywhere
  if (M(/^(?:put|test|try) (.+) in(?:to)? the (?:wind ?)?tunnel$/)) { const g = m![1], k = /wing/.test(g) ? 'wing' : /ball|sphere/.test(g) ? 'ball' : /car/.test(g) ? 'car' : 'imported'; return id === 'tunnel' ? [{ op: 'use', model: k }] : [{ op: 'go', world: 'tunnel' }, { op: 'use', model: k }]; }

  // Whole-object verbs
  if (has('apart')) {
    if (is(s, new RegExp(`^(put|bring|push) ${IT} (back )?together|^(reassemble|assemble|collapse|close)( ${IT})?( up)?$|^put it back together$`))) return [{ op: 'restore' }, { op: 'set', param: 'apart', value: 0 }];
    if (is(s, new RegExp(`^(take|pull|blow|break|bring) (${IT} )?apart( .*)?$|^(explode|disassemble|dismantle|take apart|pull apart|expand|break down|separate)( ${IT}| the parts)?( .*)?$|^show me an exploded view$|^exploded view$`)) && !is(s, /\b(just|only)\b/)) { const a = amount(s), rest = s.replace(new RegExp(`${IT}|apart|percent|\\d+|half ?way|half|completely|fully|all the way|entirely|slightly|a (little|bit)( bit)?|mostly|most of the way|by|the parts|view|show me an|exploded|(take|pull|blow|break|bring)( down)?|explode|disassemble|dismantle|expand|separate|slowly|gently`, 'g'), '').trim(); return rest ? null : [{ op: 'set', param: 'apart', value: a ?? 1 }]; }
    if (is(s, new RegExp(`^(cut|slice|section|saw|split)( ${IT})?( open| away| in half| through)*( .*)?$|^(show me |look |let me see )?(the )?(inside|cross[ -]section|section|cutaway)( of ${IT}| view)?$|^(show me )?what's inside( ${IT})?$|^see inside( ${IT})?$`)) && !is(s, /\b(only|off|and|then|,)\b|,/)) return [{ op: 'set', param: 'cut', value: amount(s.replace(/in half|split/g, '')) ?? 1 }];
    if (is(s, /^(close|undo|remove|stop|no) (the )?(cut|section|cutaway)$|^(make it )?whole$/)) return [{ op: 'set', param: 'cut', value: 0 }];
  }
  if (id === 'gearbox' || id === 'tunnel') {
    if (is(s, new RegExp(`^(stop|pause|freeze|halt|hold)( ${IT}| moving| turning| spinning| there)?$|^(turn|switch) (${IT} )?off$`))) return [{ op: 'run', on: false }];
    if (M(new RegExp(`^(?:run|start|spin|resume|play|continue|(?:turn|switch) (?:${IT} )?on|make it (?:run|spin|turn|go)|let it (?:run|spin))(?: ${IT})?( (?:very |really )?(?:slowly|slow|fast|quickly))?$`))) { const p = id === 'gearbox' ? 'speed' : 'wind', v = m![1] ? (/slow/.test(m![1]) ? (p === 'speed' ? 2 : 0.35) : (p === 'speed' ? 30 : 1)) : null; return [{ op: 'run', on: true }, ...(v === null ? [] : [{ op: 'set', param: p, value: v }])]; }
    if (M(/^(?:go |run |spin |make it |blow )?(much |a (?:bit|little) |even )?(faster|quicker|slower|harder|softer|gentler)$|^(?:speed|slow) (?:it )?(up|down)$/)) { const down = /slow|soft|gentl|down/.test(s), k = /much/.test(s) ? 2 : /bit|little/.test(s) ? 0.5 : 1; return [{ op: 'set', param: id === 'gearbox' ? 'speed' : 'wind', delta: (id === 'gearbox' ? 8 : 0.2) * k * (down ? -1 : 1) }]; }
  }
  if (id === 'tunnel') {
    if (M(/^(?:use|try|test|swap in|put in|switch to|change to|show me|show|load|give me|bring in|with|what about|now) (?:the |a |an |my )?(wing|ball|sphere|car|vehicle|own model|model|imported model|airfoil)(?: instead)?$/)) return [{ op: 'use', model: { wing: 'wing', airfoil: 'wing', ball: 'ball', sphere: 'ball', car: 'car', vehicle: 'car' }[m![1]] ?? 'imported' }];
    if (M(new RegExp(`^(?:tilt|pitch|angle|raise|lower|point)(?: ${IT}| the nose)?(?: (up|down|back|forward|level|flat))?(?: (more|a bit|a little|further))?(?: (to|by|at) (.+))?$`))) { const n = m![4] ? number(m![4]) : null, dn = /down|forward|lower/.test(s); if (m![1] === 'level' || m![1] === 'flat') return [{ op: 'set', param: 'angle', value: 0 }]; if (m![4] && n === null) return null; if (n !== null && m![3] !== 'by') return [{ op: 'set', param: 'angle', value: dn ? -n : n }]; return [{ op: 'set', param: 'angle', delta: (n ?? (/bit|little/.test(s) ? 4 : 8)) * (dn ? -1 : 1) }]; }
    if (M(/^(?:turn|switch) (?:the )?smoke (on|off)$|^(hide|show) (?:the )?smoke$/)) return [{ op: 'set', param: 'smoke', value: /off|hide/.test(s) ? 0 : 1 }];
  }
  if (id === 'targets') {
    if (is(s, /^(pull|bring|move|push) (them|it|the targets?|everything) (out|closer|forward|nearer)( .*)?$/)) return [{ op: 'set', param: 'reach', delta: 0.35 }];
    if (is(s, /^(push|move|send) (them|it|the targets?|everything) (back|away|in|further away)$/)) return [{ op: 'set', param: 'reach', delta: -0.35 }];
  }
  if (id === 'room') { const r = room(s, c); if (r) return r; }

  // Turning
  if (M(new RegExp(`^(?:turn|rotate|spin|roll|tip|flip|swing) (?:(${IT}|(?:the |my )?[a-z ]+?) )?(?:(?:to the )?(left|right|around|round|over|upside down|up|down|clockwise|anti ?clockwise|counter ?clockwise|forwards?|backwards?|back))?(?: ?(?:by )?(\\d+|[a-z]+(?:-[a-z]+)?) degrees)?(?: (?:to the )?(left|right|clockwise|up|down))?$`))) {
    const dir = m![2] ?? m![4], n = m![3] ? number(m![3]) : null, what = m![1], own = !what || new RegExp(`^${IT}$`).test(what);
    if ((dir || n !== null) && (own || hit(what))) {
      const base = { ...(own ? {} : { target: [what] }) }, d = n ?? (/around|round|over|upside|back$/.test(dir ?? '') ? 180 : 45);
      if (/over|upside|up|down|forward|backward/.test(dir ?? '')) return [{ op: 'turn', axis: 'x', degrees: /^up|back/.test(dir!) ? -d : d, ...base }];
      if (/clock/.test(dir ?? '')) return [{ op: 'turn', axis: 'z', degrees: /anti|counter/.test(dir!) ? d : -d, ...base }];
      return [{ op: 'turn', axis: 'y', degrees: dir === 'left' ? -d : d, ...base }];
    }
  }
  if (is(s, new RegExp(`^(show me|let me see|look at) (the )?(back|other side|rear|behind)( of ${IT}| side)?$`))) return [{ op: 'turn', axis: 'y', degrees: 180 }];

  // Dials by name
  for (const p of w.params) {
    const names = [...p.words, p.label.toLowerCase()].sort((a, b) => b.length - a.length).join('|');
    if (M(new RegExp(`^(?:a )?(?:(much|lot|bit|little) )?(more|less|increase|decrease|raise|lower|reduce|turn up|turn down|higher|lower)(?: the)? (?:${names})(?: (?:a (?:bit|little|lot)|by .+))?$|^turn (?:the )?(?:${names}) (up|down)(?: a (?:bit|little|lot))?$`))) { const down = /less|decrease|lower|reduce|down/.test(s), by = / by (.+)$/.exec(s), n = by ? number(by[1]) : null; return [{ op: 'set', param: p.key, delta: (n !== null ? (p.max <= 1.5 && n > 1.5 ? n / 100 : n) : (p.max - p.min) * (/much|lot/.test(s) ? 0.4 : /bit|little/.test(s) ? 0.1 : 0.2)) * (down ? -1 : 1) }]; }
    if (M(new RegExp(`^(?:set|turn|put|make|change|move|bring|take) (?:the )?(?:${names})(?: up| down)? ?(?:to|at|=)? (.+)$`)) ?? M(new RegExp(`^(?:the )?(?:${names}) (?:to |at |= ?)?(.+)$`))) {
      const v = m![1]; if (/^(up|down|higher|lower)( a (bit|little))?$/.test(v)) return [{ op: 'set', param: p.key, delta: (p.max - p.min) * (/bit|little/.test(v) ? 0.1 : 0.2) * (/down|lower/.test(v) ? -1 : 1) }];
      if (p.key === 'time') { const t = clock(v) ?? TIMES.find(([r]) => r.test(v))?.[1]; return t === undefined || t === null ? null : [{ op: 'set', param: p.key, value: t }]; }
      if (/^(max(imum)?|full|the max(imum)?|highest)$/.test(v)) return [{ op: 'set', param: p.key, value: p.max }]; if (/^(min(imum)?|the min(imum)?|lowest|nothing|off)$/.test(v)) return [{ op: 'set', param: p.key, value: p.min }];
      const pc = amount(v), n = number(v); if (pc !== null && (/percent/.test(v) || n === null)) return [{ op: 'set', param: p.key, value: p.max <= 1.5 ? pc : p.min + (p.max - p.min) * pc }]; if (n !== null && !/[a-z]{4,}/.test(v.replace(/degrees|percent|minus|negative|rpm|turns|per|minute/g, '').replace(new RegExp(Object.keys(NUMBERS).join('|'), 'g'), ''))) return [{ op: 'set', param: p.key, value: p.max <= 1.5 && n > 1.5 ? n / 100 : n }];
    }
  }

  // Parts
  if (is(s, /^(show|bring back|unhide) (everything|all|all of it|all the parts|them all|the rest)( again)?$/)) return [{ op: 'show' }, { op: 'restore' }];
  if (is(s, /^(put|move|send|bring) (it|them|everything|that|this) (back|away)( where (it|they) (was|were|belongs?|go(es)?))?$|^(done|let go|that's enough|close( it)?|stop inspecting)$/)) return [{ op: 'restore' }];
  if (M(/^(?:label|annotate|name|mark|point out|point to|caption) (.+)$/)) return hit(m![1]) ? [{ op: 'annotate', target: [m![1]] }] : several(m![1], hit, 'annotate');
  if (M(/^(?:hide|remove|take (?:off|away|out)|get rid of|drop|delete) (.+)$/)) { const op = id === 'room' ? 'remove' : 'hide', t = m![1]; return hit(t) ? [{ op, target: [t] }] : several(t, hit, op); }
  if (M(/^(?:only show|show only|show just|isolate|just show|only) (?:me )?(.+)$/) ?? M(/^show me (?:only|just) (.+)$/)) { const t = m![1].replace(/^me /, ''); return hit(t) ? [{ op: 'isolate', target: [t] }] : several(t, hit, 'isolate'); }
  if (M(/^put (?:the )?(.+?) back(?: in(?: place)?| where it (?:was|belongs))?$/) && hit(m![1])) return [{ op: 'restore', target: [m![1]] }];
  if (M(/^(?:what(?:'s| is| are| does| do)|tell me (?:more )?about|explain|describe|why is there|what's) (?:the |a |an )?(.+?)(?: (?:do|for|made of|there for))?$/) && hit(m![1])) return [{ op: 'explain', target: [m![1]] }];
  if (M(/^(?:show me|show|let me see|see|look at|have a look at|inspect|zoom in on|zoom to|focus on|bring me|bring up|pick up|grab|hand me|give me|get me|examine|where(?:'s| is| are)|find|point me to) (.+?)(?: up close| closer| close up| closely)?$/)) {
    const t = m![1], f = find(t, w.items); if (!f.ids.length) return several(t, hit, 'isolate'); const hidden = f.ids.some((i) => w.items.find((x) => x.id === i)?.hidden);
    if (/^(where|find|point)/.test(s)) return [{ op: 'annotate', target: [t] }]; if (hidden && /^show/.test(s)) return [{ op: 'show', target: [t] }];
    return f.ids.length === 1 ? [{ op: 'inspect', target: [t] }] : id === 'gearbox' || id === 'model' ? [{ op: 'isolate', target: [t] }, { op: 'annotate', target: [t] }] : [{ op: 'inspect', target: [t] }];
  }
  return null;
}
/** "the sun and the ring gear" as two targets. */
function several(t: string, hit: (n: string) => boolean, op: string): RawOp[] | null { const a = t.split(/,| and | & /).map((x) => x.trim()).filter(Boolean); return a.length > 1 && a.every(hit) ? [{ op, target: a }] : null; }

function room(s: string, c: Context): RawOp[] | null {
  const hit = (n: string) => find(n, c.world.items).ids.length > 0; let m: RegExpExecArray | null;
  if (/^(make|show) (it|me|this|the room)( in| at)? ?(life|full|real|actual)[ -]?(size|scale)|^(life|full|real|actual)[ -]?(size|scale)$|^(step|walk|go|come) (inside|in)$|^(grow|enlarge)( it)?$/.test(s)) return [{ op: 'set', param: 'scale', value: 1 }];
  if (/^(make|show) (it|me|this|the room) ?(as )?(a )?(small|model|miniature|tiny|doll'?s? ?house)( size| again)?$|^(model|dollhouse|miniature)( size| view)?$|^(step|go|come|zoom) (back|out|outside)$|^shrink( it)?$/.test(s)) return [{ op: 'set', param: 'scale', value: 0 }];
  if (/^((turn|switch|put) )?(the )?(lamps?|lights?)( (on|off))$|^(turn|switch) (on|off) (the )?(lamps?|lights?)$|^lights? out$/.test(s)) return [{ op: 'lamps', on: !/\boff\b|\bout\b/.test(s) }];
  if (/^(paint|make|colou?r|change) /.test(s)) {
    m = /^(?:paint|make|colou?r|change) (?:the |my )?(.+?) (?:to |into |in )?((?:light |dark |bright |pale |deep )?[a-z]+|#[0-9a-f]{3,6})$/.exec(s);
    if (m) { const col = toHex(m[2]) ?? toHex(m[2].split(' ').at(-1)!), t = m[1]; if (col && (/^walls?$/.test(t) || hit(t))) return [{ op: 'paint', target: [/^walls?$/.test(t) ? 'walls' : t], color: col }]; }
  }
  if (/^(make it|show me|show|set it to|set the time to|what does it look like (at|in)|how does it look (at|in)|give me|what about|i want|turn it to|see it (at|in)|let me see|it's) /.test(s) || TIMES.concat(SEASONS).some(([r]) => new RegExp(`^(?:the )?(?:${r.source})( light)?$`).test(s))) {
    const out: RawOp[] = [], t = TIMES.find(([r]) => r.test(s)), y = SEASONS.find(([r]) => r.test(s)), k = /\d/.test(s) ? clock(s) : null;
    if (y) out.push({ op: 'set', param: 'day', value: y[1] }); if (k !== null) out.push({ op: 'set', param: 'time', value: k }); else if (t) out.push({ op: 'set', param: 'time', value: t[1] });
    if (out.length && !/ and |,|\b(size|sofa|chair|lamp|plant|table|shelf|rug)\b/.test(s)) return out;
  }
  const place = (t: string): { where: string; near?: string } | null => {
    if (/^(by|next to|beside|near|at|under|in front of|to) the windows?$/.test(t)) return { where: 'window' }; if (/^(in|into|to) (the|a) (\w+ )?corner$/.test(t)) return { where: 'corner' }; if (/^(in|into|to) the (middle|centre|center)( of the room)?$/.test(t)) return { where: 'middle' };
    let q = /^(?:against|by|along|to|at|on|near) the (left|right|back|far|front)(?: wall| side| hand side)?$/.exec(t); if (q) return { where: q[1] === 'far' ? 'back' : q[1] };
    q = /^(?:to the |on the )?(left|right)(?: side)?$/.exec(t); if (q) return { where: q[1] };
    q = /^(next to|beside|by|near|close to|left of|to the left of|right of|to the right of|behind|in front of|opposite) (.+)$/.exec(t);
    return q && hit(q[2]) ? { near: q[2], where: /left/.test(q[1]) ? 'left' : /right/.test(q[1]) ? 'right' : q[1] === 'behind' ? 'behind' : /front|opposite/.test(q[1]) ? 'front' : 'beside' } : null;
  };
  const kind = (t: string): string | null => { const k = t.replace(/^(a|an|another|one more|some|the|new) /, '').replace(/^(new|second|small|big|tall|nice) /, '').trim(); return c.kinds.includes(k) ? k : c.kindWords[k] ?? null; };
  m = /^(?:add|bring in|place|put|give me|i need|we need|insert) ((?:a|an|another|one more|some|new) .+?)(?: ((?:by|next to|beside|near|at|in|into|against|along|to|on|left of|right of|behind|in front of|close to|opposite) .+))?$/.exec(s);
  if (m) { const k = kind(m[1]), p = m[2] ? place(m[2]) : {}; return k && p ? [{ op: 'add', kind: k, ...p }] : null; }
  m = /^(?:put|move|place|shift|push|drag|slide|bring|pull) (?:the |my )?(.+?) ((?:by|next to|beside|near|at|in|into|against|along|to|on|left of|right of|behind|in front of|close to|opposite|under) .+|left|right)$/.exec(s);
  if (m && hit(m[1])) { const p = place(m[2]); return p ? [{ op: 'place', target: [m[1]], ...p }] : null; }
  return null;
}

/** Splits at "and", "then" and commas only where both sides stand on their own. */
export function parse(text: string, c: Context): RawOp[] | null {
  const run = (s: string, depth: number): RawOp[] | null => {
    const t = tidy(s), one = clause(t, c); if (one) return one; if (depth > 5) return null;
    const cuts = [...t.matchAll(/,? and then |,? then |,? and |, /g)];
    for (const k of cuts) { const a = clause(tidy(t.slice(0, k.index)), c); if (!a) continue; const b = run(t.slice(k.index! + k[0].length), depth + 1); if (b) return [...a, ...b]; }
    return null;
  };
  return text.length > 300 ? null : run(text, 0);
}
void COLORS;
