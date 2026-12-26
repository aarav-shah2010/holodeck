import type { Material, Mesh } from '../geometry/types.ts';

/** Interleaved for the GPU: position f32x3, normal snorm8x4, colour + metallic unorm8x4, roughness + pattern + glow + lit unorm8x4. */
export interface GpuMesh { vertices: ArrayBuffer; indices: Uint32Array; min: [number, number, number]; max: [number, number, number] }
export const STRIDE = 24;
const cache = new WeakMap<Mesh, { mat: Material; g: GpuMesh }>();

/** Splits shared vertices along edges sharper than `crease` degrees, so curved faces shade smoothly and corners stay crisp. */
export function gpuMesh(mesh: Mesh, mat: Material, crease = 34): GpuMesh {
  const hit = cache.get(mesh); if (hit && hit.mat === mat) return hit.g;
  const P = mesh.positions, I = mesh.indices, nf = I.length / 3, nv = P.length / 3, min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i++) { const k = i % 3; if (P[i] < min[k]) min[k] = P[i]; if (P[i] > max[k]) max[k] = P[i]; }
  const q = 1e5 / Math.max(1e-6, max[0] - min[0], max[1] - min[1], max[2] - min[2]), ids = new Map<string, number>(), weld = new Uint32Array(nv);
  for (let v = 0; v < nv; v++) { const k = `${Math.round(P[v * 3] * q)},${Math.round(P[v * 3 + 1] * q)},${Math.round(P[v * 3 + 2] * q)}`; let w = ids.get(k); if (w === undefined) ids.set(k, w = ids.size); weld[v] = w; }
  const N = new Float32Array(nf * 3), ang = new Float32Array(nf * 3), start = new Uint32Array(ids.size + 1);
  for (let f = 0; f < nf; f++) {
    const [a, b, c] = [I[f * 3] * 3, I[f * 3 + 1] * 3, I[f * 3 + 2] * 3], e = [[a, b], [b, c], [c, a]].map(([u, v]) => [P[v] - P[u], P[v + 1] - P[u + 1], P[v + 2] - P[u + 2]]), l = e.map((x) => Math.hypot(x[0], x[1], x[2]) || 1e-9);
    const n = [e[0][1] * e[1][2] - e[0][2] * e[1][1], e[0][2] * e[1][0] - e[0][0] * e[1][2], e[0][0] * e[1][1] - e[0][1] * e[1][0]], L = Math.hypot(n[0], n[1], n[2]) || 1;
    for (let k = 0; k < 3; k++) { N[f * 3 + k] = n[k] / L; const p = (k + 2) % 3; ang[f * 3 + k] = Math.acos(Math.min(1, Math.max(-1, -(e[k][0] * e[p][0] + e[k][1] * e[p][1] + e[k][2] * e[p][2]) / (l[k] * l[p])))); start[weld[I[f * 3 + k]] + 1]++; }
  }
  for (let i = 0; i < ids.size; i++) start[i + 1] += start[i];
  const fill = start.slice(), ring = new Uint32Array(nf * 3);
  for (let c = 0; c < nf * 3; c++) ring[fill[weld[I[c]]]++] = c;
  const cos = Math.cos(crease * Math.PI / 180), out = new ArrayBuffer(nf * 3 * STRIDE), f32 = new Float32Array(out), i8 = new Int8Array(out), u8 = new Uint8Array(out), index = new Uint32Array(nf * 3), seen = new Map<string, number>();
  const byte = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 255), S = mesh.surf;
  let n = 0;
  for (let c = 0; c < nf * 3; c++) {
    const f = Math.floor(c / 3) * 3, v = I[c], w = weld[v];
    let x = 0, y = 0, z = 0;
    for (let k = start[w]; k < start[w + 1]; k++) { const g = Math.floor(ring[k] / 3) * 3; if (N[g] * N[f] + N[g + 1] * N[f + 1] + N[g + 2] * N[f + 2] > cos) { const a = ang[ring[k]]; x += N[g] * a; y += N[g + 1] * a; z += N[g + 2] * a; } }
    const L = Math.hypot(x, y, z) || 1, nx = Math.round(x / L * 127), ny = Math.round(y / L * 127), nz = Math.round(z / L * 127);
    const col = S && S[v * 8 + 3] ? [S[v * 8], S[v * 8 + 1], S[v * 8 + 2], S[v * 8 + 4], S[v * 8 + 5], S[v * 8 + 6], S[v * 8 + 3] === 254 ? 0 : S[v * 8 + 7], S[v * 8 + 3] === 254 ? S[v * 8 + 7] : 0] : [...mat.color.map(byte), byte(mat.metallic), byte(mat.roughness), mat.pattern ?? 0, byte(mat.glow ?? 0), byte(mat.lit ?? 0)];
    const key = `${w},${nx},${ny},${nz},${col.join()}`; let id = seen.get(key);
    if (id === undefined) {
      id = n++; seen.set(key, id); const o = id * STRIDE; f32.set([P[v * 3], P[v * 3 + 1], P[v * 3 + 2]], o / 4); i8.set([nx, ny, nz, 0], o + 12); u8.set(col, o + 16);
    }
    index[c] = id;
  }
  const g = { vertices: out.slice(0, n * STRIDE), indices: index, min, max };
  cache.set(mesh, { mat, g });
  return g;
}
