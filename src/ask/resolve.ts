import type { Item } from '../scene/types.ts';

const singular = (w: string) => (/(ss|us|is)$/.test(w) || w.length < 4 ? w : w.replace(/ies$/, 'y').replace(/(sh|ch|x)es$/, '$1').replace(/shelves$/, 'shelf').replace(/s$/, ''));
const NUM: Record<string, string> = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', first: '1', second: '2', third: '3', fourth: '4' };
export const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w && !/^(the|a|an|my|that|this|these|those|of|all|every|each|both|some|please|part|parts|piece)$/.test(w)).map((w) => NUM[w] ?? singular(w));

/** Edit distance, for typing and transcription slips. */
export function distance(a: string, b: string): number {
  let p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const q = [i]; for (let j = 1; j <= b.length; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = q; }
  return p[b.length];
}
const near = (a: string, b: string) => a === b || (a.length > 3 && b.length > 3 && !/\d/.test(a + b) && distance(a, b) <= (Math.min(a.length, b.length) > 6 ? 2 : 1));

export interface Found { ids: number[]; /** Best guesses when nothing matched. */ like: string[] }
/**
 * Finds the things a phrase refers to. Every word of the phrase must be accounted for, so "blue gear" does not
 * quietly become "gear". A phrase without a number covers the whole numbered family.
 */
export function find(phrase: string, items: Item[]): Found {
  const all = items.filter((i) => i.pick), q = words(phrase), raw = phrase.toLowerCase().trim();
  if (/^(everything|all( of (it|them))?|all( the)? (parts|things|pieces|labels|furniture)|the (parts|things|pieces|furniture)|every ?thing|them all)$/.test(raw)) return { ids: all.map((i) => i.id), like: [] };
  if (/^(the |its |all the )?(main|key|important|major|biggest|principal) (parts|pieces|components|things|bits)$/.test(raw)) { // the largest part of each kind that has something to say
    const seen = new Set<string>(), size = (i: Item) => { const p = i.mesh.positions; let lo = Infinity, hi = -Infinity; for (let k = 0; k < p.length; k += 3) { const v = Math.hypot(p[k], p[k + 1]); if (v < lo) lo = v; if (v > hi) hi = v; } return hi; };
    return { ids: all.filter((i) => { const n = i.name.replace(/ \d+$/, ''); return i.about && !/screw|bolt|nut|washer|magnet/i.test(n) && !seen.has(n) && seen.add(n); }).map((i) => ({ i, r: size(i) })).sort((a, b) => b.r - a.r).slice(0, 10).map((x) => x.i.id), like: [] };
  }
  const digits = q.filter((w) => /^\d+$/.test(w)), core = q.filter((w) => !/^\d+$/.test(w));
  if (!q.length) return { ids: [], like: [] };
  let best = 0; const hit: { id: number; s: number }[] = [];
  for (const it of all) {
    const own = words(it.name), num = own.filter((w) => /^\d+$/.test(w)); if (digits.length && digits.some((d) => !num.includes(d))) continue;
    let s = 0;
    for (const [k, n] of [it.name, ...(it.also ?? [])].entries()) {
      const w = words(n).filter((x) => !/^\d+$/.test(x)); if (!w.length || !core.every((c) => w.some((x) => near(c, x)))) continue;
      const exact = core.every((c) => w.includes(c)), full = core.length === w.length; s = Math.max(s, (full ? 4 : 2) + (exact ? 1 : 0) + (k === 0 ? 0.5 : 0));
    }
    if (s) { hit.push({ id: it.id, s }); best = Math.max(best, s); }
  }
  if (hit.length) return { ids: hit.filter((h) => h.s >= best - 0.01).map((h) => h.id), like: [] };
  const like = [...new Set(all.map((i) => i.name.replace(/ \d+$/, '')))].map((n) => ({ n, d: Math.min(...core.flatMap((c) => words(n).map((w) => distance(c, w) / Math.max(c.length, w.length))), 1) })).sort((a, b) => a.d - b.d);
  return { ids: [], like: like.filter((l) => l.d < 0.6).slice(0, 3).map((l) => l.n) };
}
/** Part names with numbered families folded together, for people and language models alike. */
export function families(items: Item[]): { name: string; count: number }[] {
  const m = new Map<string, number>(); for (const i of items) if (i.pick) { const n = i.name.replace(/ \d+$/, ''); m.set(n, (m.get(n) ?? 0) + 1); }
  return [...m].map(([name, count]) => ({ name, count }));
}
