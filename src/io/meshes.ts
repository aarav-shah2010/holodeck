import type { Material, Mesh, Part } from '../geometry/types.ts';

const PALETTE = ['b9c0c6', '3e5f8a', 'c79a4b', '7d868e', 'a8503c', '4f8580', 'd8d4c8', '4a5057', '8a7bb0', '6f9257'];
export const paletteMaterial = (i: number): Material => {
  const h = PALETTE[i % PALETTE.length];
  return { color: [0, 2, 4].map((k) => parseInt(h.slice(k, k + 2), 16) / 255) as [number, number, number], metallic: i % 3 === 2 ? 0.1 : 0.7, roughness: 0.42 };
};

/** Merge vertices that share a position, so topology can be followed across triangles. */
export function weld(positions: Float32Array, indices?: Uint32Array): Mesh {
  let ext = 0;
  for (let i = 0; i < positions.length; i++) ext = Math.max(ext, Math.abs(positions[i]));
  const q = 1 / Math.max(ext * 1e-6, 1e-9), at = new Map<string, number>(), remap = new Uint32Array(positions.length / 3), out: number[] = [];
  for (let i = 0; i < remap.length; i++) {
    const x = positions[3 * i], y = positions[3 * i + 1], z = positions[3 * i + 2], k = `${Math.round(x * q)},${Math.round(y * q)},${Math.round(z * q)}`;
    let j = at.get(k);
    if (j === undefined) { j = out.length / 3; at.set(k, j); out.push(x, y, z); }
    remap[i] = j;
  }
  const src = indices ?? Uint32Array.from({ length: remap.length }, (_, i) => i), ix: number[] = [];
  for (let t = 0; t + 2 < src.length; t += 3) {
    const a = remap[src[t]], b = remap[src[t + 1]], c = remap[src[t + 2]];
    if (a !== b && b !== c && a !== c) ix.push(a, b, c);
  }
  return { positions: new Float32Array(out), indices: new Uint32Array(ix) };
}

/** Split a mesh into its connected shells. STL has no part names, so each shell becomes a part. */
export function shellsOf(mesh: Mesh): Mesh[] {
  const n = mesh.positions.length / 3, root = Uint32Array.from({ length: n }, (_, i) => i);
  const find = (i: number) => { while (root[i] !== i) { root[i] = root[root[i]]; i = root[i]; } return i; };
  const ix = mesh.indices;
  for (let t = 0; t < ix.length; t += 3) { const a = find(ix[t]); root[find(ix[t + 1])] = a; root[find(ix[t + 2])] = a; }
  const groups = new Map<number, number[]>();
  for (let t = 0; t < ix.length; t += 3) { const r = find(ix[t]); if (!groups.has(r)) groups.set(r, []); groups.get(r)!.push(ix[t], ix[t + 1], ix[t + 2]); }
  return [...groups.values()].filter((g) => g.length >= 12).map((g) => {
    const m = new Map<number, number>(), pos: number[] = [];
    const indices = Uint32Array.from(g, (v) => { let j = m.get(v); if (j === undefined) { j = m.size; m.set(v, j); pos.push(...mesh.positions.subarray(3 * v, 3 * v + 3)); } return j; });
    return { positions: new Float32Array(pos), indices };
  });
}

export function readStl(buf: ArrayBuffer): Mesh {
  const dv = new DataView(buf), n = buf.byteLength >= 84 ? dv.getUint32(80, true) : 0;
  if (n > 0 && buf.byteLength >= 84 + n * 50 && buf.byteLength < 84 + n * 50 + 512) {
    const p = new Float32Array(n * 9);
    for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) p[t * 9 + k] = dv.getFloat32(84 + t * 50 + 12 + k * 4, true);
    return weld(p);
  }
  const nums = [...new TextDecoder().decode(buf).matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)].flatMap((m) => [+m[1], +m[2], +m[3]]);
  if (!nums.length || nums.some(Number.isNaN)) throw new Error('This STL file has no readable triangles.');
  return weld(new Float32Array(nums));
}

export function readObj(text: string): Part[] {
  const v: number[] = [], groups: { name: string; ix: number[] }[] = [];
  let cur: { name: string; ix: number[] } | null = null;
  for (const line of text.split('\n')) {
    const w = line.trim().split(/\s+/);
    if (w[0] === 'v') v.push(+w[1], +w[2], +w[3]);
    else if (w[0] === 'o' || w[0] === 'g') { cur = { name: w.slice(1).join(' ') || `Part ${groups.length + 1}`, ix: [] }; groups.push(cur); }
    else if (w[0] === 'f') {
      if (!cur) { cur = { name: 'Part 1', ix: [] }; groups.push(cur); }
      const f = w.slice(1).map((s) => { const i = parseInt(s); return i < 0 ? v.length / 3 + i : i - 1; });
      for (let i = 2; i < f.length; i++) cur.ix.push(f[0], f[i - 1], f[i]);
    }
  }
  const pos = new Float32Array(v);
  return groups.filter((g) => g.ix.length).map((g, i) => {
    const m = new Map<number, number>(), p: number[] = [];
    const ix = Uint32Array.from(g.ix, (k) => { let j = m.get(k); if (j === undefined) { j = m.size; m.set(k, j); p.push(pos[3 * k], pos[3 * k + 1], pos[3 * k + 2]); } return j; });
    return { id: i, name: g.name, mesh: weld(new Float32Array(p), ix), material: paletteMaterial(i) };
  });
}

/* ---- 3MF: a zip of XML ---- */
async function unzip(buf: ArrayBuffer): Promise<Map<string, () => Promise<string>>> {
  const dv = new DataView(buf), out = new Map<string, () => Promise<string>>();
  let e = buf.byteLength - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('This .3mf file is damaged: it is not a valid zip.');
  let o = dv.getUint32(e + 16, true);
  for (let i = dv.getUint16(e + 10, true); i > 0; i--) {
    const method = dv.getUint16(o + 10, true), size = dv.getUint32(o + 20, true), nl = dv.getUint16(o + 28, true), at = dv.getUint32(o + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buf, o + 46, nl));
    const start = at + 30 + dv.getUint16(at + 26, true) + dv.getUint16(at + 28, true), raw = new Uint8Array(buf, start, size);
    out.set(name.replace(/^\//, ''), async () => (method === 0 ? new TextDecoder().decode(raw) : new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text()));
    o += 46 + nl + dv.getUint16(o + 30, true) + dv.getUint16(o + 32, true);
  }
  return out;
}
const attrs = (s: string) => Object.fromEntries([...s.matchAll(/([\w:]+)\s*=\s*"([^"]*)"/g)].map((m) => [m[1].replace(/^.*:/, ''), m[2]]));

export async function read3mf(buf: ArrayBuffer): Promise<Part[]> {
  const zip = await unzip(buf);
  type Obj = { name?: string; mesh?: Mesh; comps: { id: string; m: number[] }[] };
  const objs = new Map<string, Obj>(), items: { id: string; m: number[] }[] = [];
  const mat = (s?: string) => (s ? s.trim().split(/\s+/).map(Number) : [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
  const SCALE: Record<string, number> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
  let unit = 1;
  const main = [...zip.keys()].filter((k) => k.endsWith('.model')).sort((a) => (/3dmodel\.model$/i.test(a) ? -1 : 1));
  for (const file of main) {
    const x = await zip.get(file)!(), key = (path: string | undefined, id: string) => `${(path ?? '/' + file).replace(/^\//, '')}#${id}`;
    if (file === main[0]) unit = SCALE[/<model[^>]*\sunit="(\w+)"/.exec(x)?.[1] ?? 'millimeter'] ?? 1;
    for (const m of x.matchAll(/<object\b([^>]*)>([\s\S]*?)<\/object>/g)) {
      const a = attrs(m[1]), o: Obj = { name: a.name, comps: [] };
      const vs = [...m[2].matchAll(/<vertex\b([^>]*)\/>/g)].flatMap((v) => { const q = attrs(v[1]); return [+q.x, +q.y, +q.z]; });
      if (vs.length) o.mesh = weld(new Float32Array(vs), Uint32Array.from([...m[2].matchAll(/<triangle\b([^>]*)\/>/g)].flatMap((t) => { const q = attrs(t[1]); return [+q.v1, +q.v2, +q.v3]; })));
      for (const c of m[2].matchAll(/<component\b([^>]*)\/>/g)) { const q = attrs(c[1]); o.comps.push({ id: key(q.path, q.objectid), m: mat(q.transform) }); }
      objs.set(key(undefined, a.id), o);
    }
    if (file === main[0]) for (const b of x.matchAll(/<item\b([^>]*)\/>/g)) { const q = attrs(b[1]); items.push({ id: key(q.path, q.objectid), m: mat(q.transform) }); }
  }
  const parts: Part[] = [];
  const mul = (a: number[], b: number[]) => { // row vectors: p' = p * a * b
    const o: number[] = [];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) o.push([0, 1, 2].reduce((s, k) => s + a[r * 3 + k] * b[k * 3 + c], 0) + (r === 3 ? b[9 + c] : 0));
    return o;
  };
  const emit = (id: string, m: number[], name?: string, depth = 0) => {
    const o = objs.get(id);
    if (!o || depth > 16) return;
    if (o.mesh) {
      const p = o.mesh.positions, q = new Float32Array(p.length);
      for (let i = 0; i < p.length; i += 3) for (let c = 0; c < 3; c++) q[i + c] = (p[i] * m[c] + p[i + 1] * m[3 + c] + p[i + 2] * m[6 + c] + m[9 + c]) * unit;
      parts.push({ id: parts.length, name: o.name || name || `Part ${parts.length + 1}`, mesh: { positions: q, indices: o.mesh.indices }, material: paletteMaterial(parts.length) });
    }
    for (const c of o.comps) emit(c.id, mul(c.m, m), o.name, depth + 1);
  };
  for (const it of items) emit(it.id, it.m);
  return parts;
}
