import { cross, dot, len, norm, scale, sub, type Vec3 } from './math.ts';
import type { Part, PartInfo } from './types.ts';

/**
 * Motion directions worth testing. Real assemblies come apart along their flat faces and
 * turned axes, so the candidates are read from the geometry instead of sampled blindly.
 * Returns axes: each stands for both +d and -d.
 */
export function candidateAxes(parts: Part[], info: PartInfo[], limit = 30): Vec3[] {
  const COS = Math.cos((2.5 * Math.PI) / 180);
  const axes: { d: Vec3; w: number }[] = [
    { d: [0, 0, 1], w: Infinity }, { d: [1, 0, 0], w: Infinity }, { d: [0, 1, 0], w: Infinity },
  ];
  const vote = (d: Vec3, w: number) => {
    for (const a of axes) if (Math.abs(dot(a.d, d)) > COS) { a.w += w; return; }
    axes.push({ d, w });
  };
  const seen = new Map<string, number>();
  parts.forEach((part, i) => {
    const I = info[i];
    if (I.axis) vote(I.axis, 1);
    // Many copies of one part add directions only if they are posed differently, so keep them all but cap work.
    const n = (seen.get(I.signature) ?? 0) + 1;
    seen.set(I.signature, n);
    if (n > 24) return;
    const { positions: p, indices: ix } = part.mesh;
    const bins: { d: Vec3; a: number }[] = [];
    for (let t = 0; t < ix.length; t += 3) {
      const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3;
      const A: Vec3 = [p[a], p[a + 1], p[a + 2]];
      const nrm = cross(sub([p[b], p[b + 1], p[b + 2]], A), sub([p[c], p[c + 1], p[c + 2]], A));
      const L = len(nrm);
      if (L < 1e-12) continue;
      const d = scale(nrm, 1 / L);
      const hit = bins.find((q) => Math.abs(dot(q.d, d)) > 0.9998);
      if (hit) hit.a += L / 2; else if (bins.length < 400) bins.push({ d, a: L / 2 });
    }
    bins.sort((x, y) => y.a - x.a);
    for (const q of bins.slice(0, 6)) if (q.a > 0.07 * I.area) vote(norm(q.d), Math.min(1, q.a / I.area));
  });
  return axes.sort((a, b) => b.w - a.w).slice(0, limit).map((a) => a.d);
}
