import type { Assembly, Material, Part, Plan } from '../geometry/types.ts';
import type { Vec3 } from '../geometry/math.ts';

type M4 = number[]; // column-major
const I4: M4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const mul = (a: M4, b: M4): M4 => {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
};
function trs(n: any): M4 {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1], [a, b, c] = n.scale ?? [1, 1, 1], t = n.translation ?? [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * a, 2 * (x * y + z * w) * a, 2 * (x * z - y * w) * a, 0,
    2 * (x * y - z * w) * b, (1 - 2 * (x * x + z * z)) * b, 2 * (y * z + x * w) * b, 0,
    2 * (x * z + y * w) * c, 2 * (y * z - x * w) * c, (1 - 2 * (x * x + y * y)) * c, 0, t[0], t[1], t[2], 1,
  ];
}
const srgb = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
const linear = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);

/** Read a .glb. glTF is y-up metres; Holodeck works in z-up millimetres. */
export function readGlb(buf: ArrayBuffer, name: string): Assembly {
  const dv = new DataView(buf);
  if (dv.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new Error('This is not a binary glTF (.glb) file.');
  let json: any, bin: Uint8Array | undefined;
  for (let o = 12; o + 8 <= dv.byteLength;) {
    const L = dv.getUint32(o, true), type = dv.getUint32(o + 4, true);
    if (o + 8 + L > dv.byteLength) throw new Error('The .glb file is cut short. Export it again.');
    const body = new Uint8Array(buf, o + 8, L);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(body)); else if (type === 0x004e4942) bin = body;
    o += 8 + L;
  }
  if (!json) throw new Error('The .glb file has no scene description.');
  const need = (json.extensionsRequired ?? []).filter((e: string) => /draco|meshopt|quantization/i.test(e));
  if (need.length) throw new Error(`This .glb uses compression Holodeck cannot read (${need.join(', ')}). Export it uncompressed.`);
  const COMP: Record<number, any> = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
  const W: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
  const accessor = (i: number) => {
    const a = json.accessors[i], v = json.bufferViews[a.bufferView], C = COMP[a.componentType], w = W[a.type];
    if (v.buffer !== 0 || json.buffers[0].uri || !bin) throw new Error('This glTF keeps geometry in a separate file. Export it as a single .glb.');
    const stride = v.byteStride ?? C.BYTES_PER_ELEMENT * w, at = bin.byteOffset + (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const out = new C(a.count * w);
    for (let e = 0; e < a.count; e++) out.set(new C(bin.buffer.slice(at + e * stride, at + e * stride + C.BYTES_PER_ELEMENT * w)), e * w);
    return out;
  };
  const material = (i: number | undefined): Material => {
    const p = i === undefined ? {} : json.materials?.[i]?.pbrMetallicRoughness ?? {};
    const c = p.baseColorFactor ?? [0.6, 0.62, 0.64, 1];
    return { color: [srgb(c[0]), srgb(c[1]), srgb(c[2])], metallic: p.metallicFactor ?? 0.2, roughness: p.roughnessFactor ?? 0.5 };
  };
  const parts: Part[] = [];
  const visit = (ni: number, parent: M4) => {
    const n = json.nodes[ni], m = mul(parent, trs(n));
    if (n.mesh !== undefined) {
      const shells: { pos: Float32Array; ix: Uint32Array; mat: Material }[] = [];
      for (const pr of json.meshes[n.mesh].primitives) {
        if ((pr.mode ?? 4) !== 4) continue;
        const p = accessor(pr.attributes.POSITION) as Float32Array, pos = new Float32Array(p.length);
        for (let i = 0; i < p.length; i += 3) {
          const q = [0, 1, 2].map((r) => (m[r] * p[i] + m[4 + r] * p[i + 1] + m[8 + r] * p[i + 2] + m[12 + r]) * 1000);
          pos[i] = q[0]; pos[i + 1] = -q[2]; pos[i + 2] = q[1];
        }
        const ix = pr.indices === undefined ? Uint32Array.from({ length: p.length / 3 }, (_, k) => k) : Uint32Array.from(accessor(pr.indices));
        shells.push({ pos, ix, mat: material(pr.material) });
      }
      if (shells.length) parts.push(mergeShells(parts.length, n.name ?? json.meshes[n.mesh].name ?? `Part ${parts.length + 1}`, shells, n.extras?.flexible));
    }
    for (const c of n.children ?? []) visit(c, m);
  };
  const scene = json.scenes?.[json.scene ?? 0];
  for (const r of scene?.nodes ?? json.nodes.map((_: unknown, i: number) => i)) visit(r, I4);
  return { name, parts };
}

function mergeShells(id: number, name: string, shells: { pos: Float32Array; ix: Uint32Array; mat: Material }[], flexible?: boolean): Part {
  const nv = shells.reduce((s, q) => s + q.pos.length, 0), ni = shells.reduce((s, q) => s + q.ix.length, 0);
  const positions = new Float32Array(nv), indices = new Uint32Array(ni), surf = shells.length > 1 ? new Uint8Array((nv / 3) * 8) : undefined;
  let p = 0, q = 0;
  for (const s of shells) {
    positions.set(s.pos, p);
    s.ix.forEach((x, i) => { indices[q + i] = x + p / 3; });
    if (surf) for (let i = 0; i < s.pos.length / 3; i++) surf.set([...s.mat.color.map((x) => x * 255), 255, s.mat.metallic * 255, s.mat.roughness * 255, 0, 0], (p / 3 + i) * 8);
    p += s.pos.length; q += s.ix.length;
  }
  return { id, name, mesh: { positions, indices, surf }, material: shells[0].mat, ...(flexible ? { flexible } : {}) };
}

/** Write a .glb. With a plan, the file carries the teardown as an animation any glTF viewer can play. */
export function writeGlb(asm: Assembly, plan?: Plan, secondsPerStep = 1): ArrayBuffer {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const views: any[] = [], accessors: any[] = [], materials: any[] = [], matIx = new Map<string, number>();
  const push = (a: Float32Array | Uint32Array, type: string, extra: object = {}, target?: number) => {
    views.push({ buffer: 0, byteOffset: size, byteLength: a.byteLength, ...(target ? { target } : {}) });
    chunks.push(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)); size += a.byteLength;
    const w = type === 'VEC3' ? 3 : 1;
    accessors.push({ bufferView: views.length - 1, componentType: a instanceof Float32Array ? 5126 : 5125, count: a.length / w, type, ...extra });
    return accessors.length - 1;
  };
  const mat = (c: Vec3, m: number, r: number) => {
    const k = [...c, m, r].map((x) => x.toFixed(3)).join();
    if (!matIx.has(k)) { matIx.set(k, materials.length); materials.push({ pbrMetallicRoughness: { baseColorFactor: [...c.map(linear), 1], metallicFactor: m, roughnessFactor: r } }); }
    return matIx.get(k)!;
  };
  const yup = (p: ArrayLike<number>) => { const o = new Float32Array(p.length); for (let i = 0; i < p.length; i += 3) { o[i] = p[i] / 1000; o[i + 1] = p[i + 2] / 1000; o[i + 2] = -p[i + 1] / 1000; } return o; };
  const meshes = asm.parts.map((p) => {
    const pos = yup(p.mesh.positions), min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pos.length; i++) { min[i % 3] = Math.min(min[i % 3], pos[i]); max[i % 3] = Math.max(max[i % 3], pos[i]); }
    const POSITION = push(pos, 'VEC3', { min, max }, 34962), byMat = new Map<number, number[]>(), s = p.mesh.surf;
    for (let t = 0; t < p.mesh.indices.length; t += 3) {
      const v = p.mesh.indices[t] * 8;
      const k = s ? mat([s[v] / 255, s[v + 1] / 255, s[v + 2] / 255], s[v + 4] / 255, s[v + 5] / 255) : mat(p.material.color, p.material.metallic, p.material.roughness);
      if (!byMat.has(k)) byMat.set(k, []);
      byMat.get(k)!.push(p.mesh.indices[t], p.mesh.indices[t + 1], p.mesh.indices[t + 2]);
    }
    return { name: p.name, primitives: [...byMat].map(([material, ix]) => ({ attributes: { POSITION }, indices: push(new Uint32Array(ix), 'SCALAR', {}, 34963), material })) };
  });
  const nodes: any[] = asm.parts.map((p, i) => ({ name: p.name, mesh: i, ...(p.flexible ? { extras: { flexible: true } } : {}) }));
  let animations: any[] | undefined;
  if (plan?.steps.length) {
    const tracks = new Map<number, { t: number[]; v: number[] }>();
    plan.steps.forEach((s, i) => s.moves.forEach((m) => {
      if (!tracks.has(m.part)) tracks.set(m.part, { t: [0], v: [0, 0, 0] });
      const k = tracks.get(m.part)!, a = i * secondsPerStep, L = m.path.reduce((x, q) => x + Math.hypot(...q), 0);
      let at = k.v.slice(-3), run = 0;
      if (k.t.at(-1)! < a) { k.t.push(a); k.v.push(...at); }
      for (const seg of m.path) { run += Math.hypot(...seg); at = at.map((x, j) => x + seg[j]); k.t.push(a + (run / L) * secondsPerStep * 0.85); k.v.push(...at); }
    }));
    const samplers: any[] = [], channels: any[] = [];
    for (const [node, k] of tracks) {
      samplers.push({ input: push(new Float32Array(k.t), 'SCALAR', { min: [k.t[0]], max: [k.t.at(-1)!] }), output: push(yup(k.v), 'VEC3'), interpolation: 'LINEAR' });
      channels.push({ sampler: samplers.length - 1, target: { node, path: 'translation' } });
    }
    animations = [{ name: 'Teardown', samplers, channels }];
  }
  const json = { asset: { version: '2.0', generator: 'Holodeck' }, scene: 0, scenes: [{ name: asm.name, nodes: nodes.map((_, i) => i) }], nodes, meshes, materials, accessors, bufferViews: views, buffers: [{ byteLength: size }], ...(animations ? { animations } : {}) };
  let j = new TextEncoder().encode(JSON.stringify(json));
  if (j.length % 4) { const q = new Uint8Array(Math.ceil(j.length / 4) * 4).fill(32); q.set(j); j = q; }
  const out = new Uint8Array(28 + j.length + size), dv = new DataView(out.buffer);
  [0x46546c67, 2, out.length, j.length, 0x4e4f534a].forEach((x, i) => dv.setUint32(i * 4, x, true));
  out.set(j, 20);
  dv.setUint32(20 + j.length, size, true); dv.setUint32(24 + j.length, 0x004e4942, true);
  let o = 28 + j.length;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out.buffer;
}
