import { cross, dot, eigenSym3, norm, scale, sub, type Vec3 } from './math.ts';
import type { Mesh, Part, PartInfo, PartKind } from './types.ts';

/** Volume, area, centroid and covariance from the signed tetrahedra of a closed mesh. */
export function massProperties(mesh: Mesh) {
  const { positions: p, indices: ix } = mesh;
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) {
    if (p[i + k] < min[k]) min[k] = p[i + k];
    if (p[i + k] > max[k]) max[k] = p[i + k];
  }
  // Integrate about the box centre so small parts far from the origin keep their precision.
  const o: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  let vol = 0, area = 0;
  const m: Vec3 = [0, 0, 0], c = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const at = (i: number): Vec3 => [p[3 * i] - o[0], p[3 * i + 1] - o[1], p[3 * i + 2] - o[2]];
  for (let t = 0; t < ix.length; t += 3) {
    const A = at(ix[t]), B = at(ix[t + 1]), C = at(ix[t + 2]);
    const n = cross(sub(B, A), sub(C, A));
    area += Math.hypot(n[0], n[1], n[2]) / 2;
    const v = dot(A, cross(B, C)) / 6;
    vol += v;
    for (let i = 0; i < 3; i++) {
      m[i] += (v * (A[i] + B[i] + C[i])) / 4;
      for (let j = 0; j < 3; j++) {
        const s = A[i] + B[i] + C[i], r = A[j] + B[j] + C[j];
        c[i][j] += (v * (s * r + A[i] * A[j] + B[i] * B[j] + C[i] * C[j])) / 20;
      }
    }
  }
  const safe = Math.abs(vol) > 1e-12 ? vol : 1;
  const g: Vec3 = scale(m, 1 / safe);
  const cov = c.map((r, i) => r.map((x, j) => x / safe - g[i] * g[j]));
  return { volume: vol, area, centroid: [g[0] + o[0], g[1] + o[1], g[2] + o[2]] as Vec3, cov, min, max };
}

/** Flip a mesh whose triangles wind inward, so that "inside" means the same thing everywhere. */
export function orientOutward(mesh: Mesh): Mesh {
  if (massProperties(mesh).volume >= 0) return mesh;
  const ix = mesh.indices.slice();
  for (let t = 0; t < ix.length; t += 3) { const x = ix[t]; ix[t] = ix[t + 1]; ix[t + 1] = x; }
  return { ...mesh, indices: ix };
}

const NAME_HINTS: [RegExp, PartKind][] = [
  [/circlip|snap.?ring|retaining.?clip|e.?clip/i, 'clip'],
  [/screw|bolt|shcs|bhcs|fhcs|din.?(912|7991|7984)|iso.?(4762|7380|10642)/i, 'screw'],
  [/\bnut\b|nyloc/i, 'nut'],
  [/washer|o.?ring|shim|spacer/i, 'ring'],
  [/dowel|\bpin\b/i, 'pin'],
];

export function analysePart(part: Part, assemblyVolume: number): PartInfo {
  const mp = massProperties(part.mesh);
  const { values, vectors } = eigenSym3(mp.cov);
  // A turned part has two equal in-plane moments. Find the odd one out.
  const order = [0, 1, 2].sort((a, b) => values[a] - values[b]);
  const [lo, mid, hi] = order.map((i) => values[i]);
  let axis: Vec3 | null = null;
  const near = (a: number, b: number) => Math.abs(a - b) < 0.03 * Math.max(Math.abs(a), Math.abs(b), 1e-12);
  if (near(mid, hi)) axis = vectors[order[0]];
  else if (near(lo, mid)) axis = vectors[order[2]];

  let radius = 0, length = 0, headRatio = 1, hollow = 0;
  if (axis) {
    const p = part.mesh.positions, a = norm(axis);
    const BINS = 24;
    let t0 = Infinity, t1 = -Infinity, rmin = Infinity;
    const n = p.length / 3, ts = new Float64Array(n), rs = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const q: Vec3 = [p[3 * i] - mp.centroid[0], p[3 * i + 1] - mp.centroid[1], p[3 * i + 2] - mp.centroid[2]];
      const t = dot(q, a), r = Math.sqrt(Math.max(0, dot(q, q) - t * t));
      ts[i] = t; rs[i] = r;
      t0 = Math.min(t0, t); t1 = Math.max(t1, t); radius = Math.max(radius, r); rmin = Math.min(rmin, r);
    }
    length = t1 - t0;
    // Sweep each triangle edge into bins: a plain cylinder only has vertices at its ends.
    const prof = new Float64Array(BINS);
    const bin = (t: number) => Math.min(BINS - 1, Math.max(0, Math.floor(((t - t0) / (length || 1)) * BINS)));
    const ix = part.mesh.indices;
    for (let e = 0; e < ix.length; e++) {
      const i = ix[e], j = ix[e % 3 === 2 ? e - 2 : e + 1];
      if (Math.abs(rs[i] - rs[j]) > radius * 0.08) continue; // skip faces across a shoulder
      const b0 = bin(Math.min(ts[i], ts[j]) + 1e-6), b1 = bin(Math.max(ts[i], ts[j]) - 1e-6);
      for (let b = b0; b <= b1; b++) prof[b] = Math.max(prof[b], Math.min(rs[i], rs[j]));
    }
    const ends = [prof[1], prof[BINS - 2]], midR = [...prof].sort((x, y) => x - y)[BINS >> 1] || radius;
    if (ends[1] >= ends[0]) headRatio = ends[1] / (Math.min(ends[0], midR) || radius);
    else { headRatio = ends[0] / (Math.min(ends[1], midR) || radius); axis = scale(axis, -1); }
    // A hole through the middle: the solid's material never reaches the axis.
    const solidEnds = capReachesAxis(part.mesh, mp.centroid, a);
    hollow = solidEnds ? 0 : rmin / radius;
  }

  let kind: PartKind = 'body';
  const small = mp.volume < assemblyVolume * 0.03;
  const hint = NAME_HINTS.find(([re]) => re.test(part.name));
  if (hint) kind = hint[1];
  else if (axis && small && hollow === 0 && headRatio > 1.25 && length > radius * 1.4) kind = 'screw';
  else if (axis && small && hollow === 0 && headRatio < 1.12 && length > radius * 3) kind = 'pin';
  else if (axis && small && hollow > 0.35 && length < radius * 0.6) kind = 'ring';

  const sig = [mp.volume, mp.area, ...[lo, mid, hi].map((x) => Math.sqrt(Math.max(0, x)))]
    .map((x) => (x > 0 ? Math.round(Math.log(x) * 120) : 0)).join('/');
  return {
    kind, volume: mp.volume, area: mp.area, centroid: mp.centroid, min: mp.min, max: mp.max,
    axis: axis && norm(axis), radius, length, signature: sig,
  };
}

/** True if a line along the axis passes through solid material. */
function capReachesAxis(mesh: Mesh, c: Vec3, a: Vec3): boolean {
  const { positions: p, indices: ix } = mesh;
  for (let t = 0; t < ix.length; t += 3) {
    const P = [0, 1, 2].map((k) => {
      const i = ix[t + k] * 3; return [p[i] - c[0], p[i + 1] - c[1], p[i + 2] - c[2]] as Vec3;
    });
    const s = [0, 1, 2].map((k) => dot(cross(P[k], P[(k + 1) % 3]), a));
    if ((s[0] > 1e-9 && s[1] > 1e-9 && s[2] > 1e-9) || (s[0] < -1e-9 && s[1] < -1e-9 && s[2] < -1e-9)) return true;
    // The axis often runs exactly through a fan centre vertex.
    for (const q of P) { const h = dot(q, a); if (dot(q, q) - h * h < 1e-8) return true; }
  }
  return false;
}

export function analyse(parts: Part[]): PartInfo[] {
  const total = parts.reduce((s, p) => s + Math.abs(massProperties(p.mesh).volume), 0);
  return parts.map((p) => analysePart(p, total));
}
