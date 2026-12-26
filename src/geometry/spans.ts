import type { Vec3 } from './math.ts';
import type { Mesh } from './types.ts';

/** A mesh seen along one axis: in-plane coordinates u, v and depth t. */
export interface Projected {
  u: Float64Array; v: Float64Array; t: Float64Array; ix: Uint32Array;
  u0: number; u1: number; v0: number; v1: number; t0: number; t1: number;
}

/**
 * Solid material along parallel rays. For every pixel of a w*h window at (x0, y0),
 * spans offs[p]..offs[p+1] hold the [a, b] depth intervals where the ray is inside the part.
 */
export interface Spans {
  x0: number; y0: number; w: number; h: number;
  offs: Uint32Array; a: Float32Array; b: Float32Array;
}

export function project(mesh: Mesh, f: { u: Vec3; v: Vec3; d: Vec3 }): Projected {
  const p = mesh.positions, n = p.length / 3;
  const u = new Float64Array(n), v = new Float64Array(n), t = new Float64Array(n);
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity, t0 = Infinity, t1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = p[3 * i], y = p[3 * i + 1], z = p[3 * i + 2];
    const a = x * f.u[0] + y * f.u[1] + z * f.u[2];
    const b = x * f.v[0] + y * f.v[1] + z * f.v[2];
    const c = x * f.d[0] + y * f.d[1] + z * f.d[2];
    u[i] = a; v[i] = b; t[i] = c;
    if (a < u0) u0 = a; if (a > u1) u1 = a;
    if (b < v0) v0 = b; if (b > v1) v1 = b;
    if (c < t0) t0 = c; if (c > t1) t1 = c;
  }
  return { u, v, t, ix: mesh.indices, u0, u1, v0, v1, t0, t1 };
}

// Rays sit at an irrational offset inside each pixel, so they never graze the axis-aligned
// edges CAD models are full of.
const JU = 0.5 + 0.0317281, JV = 0.5 - 0.0271828;

/** Scan-convert a projected mesh into depth intervals over a pixel window. */
export function rasterSpans(P: Projected, ou: number, ov: number, px: number, x0: number, y0: number, w: number, h: number): Spans {
  const np = w * h;
  const count = new Uint32Array(np + 1);
  const { u, v, t, ix } = P;
  let hits: Float32Array = new Float32Array(0), sign: Int8Array = new Int8Array(0), fill: Uint32Array = count;

  for (let pass = 0; pass < 2; pass++) {
    if (pass === 1) {
      let s = 0;
      for (let i = 0; i <= np; i++) { const c = count[i]; count[i] = s; s += c; }
      hits = new Float32Array(s); sign = new Int8Array(s); fill = count.slice(0, np);
    }
    for (let k = 0; k < ix.length; k += 3) {
      const A = ix[k], B = ix[k + 1], C = ix[k + 2];
      // Pixel coordinates in which ray (i, j) sits exactly at (i, j).
      const ax = (u[A] - ou) / px - JU, ay = (v[A] - ov) / px - JV;
      const bx = (u[B] - ou) / px - JU, by = (v[B] - ov) / px - JV;
      const cx = (u[C] - ou) / px - JU, cy = (v[C] - ov) / px - JV;
      const lo = Math.min(ay, by, cy), hi = Math.max(ay, by, cy);
      const j0 = Math.max(y0, Math.ceil(lo)), j1 = Math.min(y0 + h, Math.ceil(hi));
      if (j0 >= j1) continue;
      if (Math.max(ax, bx, cx) < x0 || Math.min(ax, bx, cx) > x0 + w) continue;
      const det = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (det === 0) continue;
      const s = det > 0 ? -1 : 1; // facing +d means the ray leaves the solid here
      const dtdx = ((t[B] - t[A]) * (cy - ay) - (t[C] - t[A]) * (by - ay)) / det;
      const dtdy = ((t[C] - t[A]) * (bx - ax) - (t[B] - t[A]) * (cx - ax)) / det;
      for (let j = j0; j < j1; j++) {
        // Crossing points are computed from canonically ordered endpoints, so neighbours
        // sharing an edge agree on every pixel and no ray leaks through a seam.
        let xa = NaN, xb = NaN;
        for (let e = 0; e < 3; e++) {
          let x1 = e === 0 ? ax : e === 1 ? bx : cx, y1 = e === 0 ? ay : e === 1 ? by : cy;
          let x2 = e === 0 ? bx : e === 1 ? cx : ax, y2 = e === 0 ? by : e === 1 ? cy : ay;
          if (y1 > y2 || (y1 === y2 && x1 > x2)) { let q = x1; x1 = x2; x2 = q; q = y1; y1 = y2; y2 = q; }
          if (!(y1 <= j && j < y2)) continue;
          const x = x1 + ((j - y1) / (y2 - y1)) * (x2 - x1);
          if (xa !== xa) xa = x; else xb = x;
        }
        if (xb !== xb) continue;
        if (xa > xb) { const q = xa; xa = xb; xb = q; }
        const i0 = Math.max(x0, Math.ceil(xa)), i1 = Math.min(x0 + w, Math.ceil(xb));
        const row = (j - y0) * w - x0;
        if (pass === 0) { for (let i = i0; i < i1; i++) count[row + i]++; }
        else {
          const base = t[A] + dtdy * (j - ay) - dtdx * ax;
          for (let i = i0; i < i1; i++) { const q = fill[row + i]++; hits[q] = base + dtdx * i; sign[q] = s; }
        }
      }
    }
  }

  // Sort each ray's hits and pair them into solid intervals by winding number.
  const offs = new Uint32Array(np + 1);
  const a = new Float32Array(hits.length), b = new Float32Array(hits.length);
  let o = 0;
  for (let q = 0; q < np; q++) {
    offs[q] = o;
    const s0 = count[q], s1 = count[q + 1];
    if (s1 - s0 < 2) continue;
    for (let i = s0 + 1; i < s1; i++) {
      const x = hits[i], g = sign[i];
      let j = i - 1;
      // On a tie, entering comes first so touching shells merge into one interval.
      while (j >= s0 && (hits[j] > x || (hits[j] === x && sign[j] < g))) { hits[j + 1] = hits[j]; sign[j + 1] = sign[j]; j--; }
      hits[j + 1] = x; sign[j + 1] = g;
    }
    let wn = 0, ok = true, start = 0;
    const back = o;
    for (let i = s0; i < s1; i++) {
      if (sign[i] > 0) { if (wn === 0) start = hits[i]; wn++; }
      else { wn--; if (wn < 0) { ok = false; break; } if (wn === 0) { a[o] = start; b[o++] = hits[i]; } }
    }
    if (!ok || wn !== 0) {
      // Open or inconsistently wound mesh. Use even-odd pairs, or treat the ray as solid throughout.
      o = back;
      if ((s1 - s0) % 2 === 0) for (let i = s0; i < s1; i += 2) { a[o] = hits[i]; b[o++] = hits[i + 1]; }
      else { a[o] = hits[s0]; b[o++] = hits[s1 - 1]; }
    }
  }
  offs[np] = o;
  return { x0, y0, w, h, offs, a: a.slice(0, o), b: b.slice(0, o) };
}
