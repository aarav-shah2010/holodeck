import type { Material, Mesh } from '../geometry/types.ts';
import { circle, cylinder, extrude, lathe, map, roundRect, tube } from '../geometry/cad.ts';
import type { Vec3 } from '../geometry/math.ts';
import { join, mat, shift, softBox, upright } from './kit.ts';

/** Furniture in real millimetres, y up, standing on y = 0, facing +z. All original, built from code. */
export interface Piece { kind: string; name: string; also: string[]; w: number; d: number; h: number; mesh: Mesh; material: Material; /** Part of the piece that `paint` recolours. */ lamp?: Vec3; flat?: boolean; /** Free floor wanted in front, mm. */ clear: number; hangs?: boolean }
type Bit = [Mesh, Material];
const oak = mat('b98d5e', 0.45, 6), walnut = mat('6f4a30', 0.42, 6), black = mat('24272a', 0.4, 0, 0.6), brass = mat('c9a052', 0.3, 0, 1), linen = mat('d8d0c0', 0.9, 2), pot = mat('c4704a', 0.75, 3);
const leg = (r0: number, r1: number, h: number, x: number, z: number, m: Material): Bit => [shift(upright(lathe([[0, 0], [r0, 0], [r1, h], [0, h]], 20)), x, 0, z), m];
const disc = (r: number, y0: number, y1: number, m: Material, ch = 4): Bit => [upright(cylinder(r, y0, y1, 72, ch)), m];
const four = (x: number, z: number, f: (x: number, z: number) => Bit): Bit[] => [f(-x, -z), f(x, -z), f(-x, z), f(x, z)];
const cloth = (h: string) => mat(h, 0.92, 2);

function sofa(c: Material, w: number, seats: number): Bit[] {
  const d = 900, arm = 150, sw = (w - 2 * arm) / seats, out: Bit[] = [[softBox(w - 20, 190, d - 60, 40, [0, 215, 0]), c]];
  for (const s of [-1, 1]) out.push([softBox(arm, 470, d, 62, [s * (w / 2 - arm / 2), 345, 0], 10), c]);
  out.push([softBox(w - 2 * arm + 20, 470, 180, 70, [0, 480, -d / 2 + 95], 8), c]);
  for (let i = 0; i < seats; i++) { const x = -w / 2 + arm + sw * (i + 0.5); out.push([softBox(sw - 6, 150, d - 210, 55, [x, 375, 85], 24), c]); const b = softBox(sw - 14, 390, 170, 70, [0, 0, 0], 30); out.push([map(b, (a, y, z) => [a + x, y * 0.98 + 600 - z * 0.2, z + y * 0.0 - d / 2 + 245 - y * 0.2]), c]); }
  return [...out, ...four(w / 2 - 110, d / 2 - 110, (x, z) => leg(16, 24, 130, x, z, walnut))];
}
function plant(): Bit[] {
  const out: Bit[] = [[upright(lathe([[0, 0], [150, 0], [185, 300], [168, 300], [160, 270], [0, 270]], 48)), pot], [upright(cylinder(158, 262, 274, 40, 2)), mat('3a2a20', 0.95, 9)]], green = [mat('3f6b3a', 0.55, 10), mat('567f41', 0.55, 10), mat('2f5733', 0.55, 10)];
  let s = 11; const r = () => ((s = Math.imul(s ^ (s >>> 13), 1274126177) + 12345 | 0) >>> 8) / 16777216;
  for (let i = 0; i < 26; i++) { // broad leaves on arching stems
    const a = i * 2.399963, el = 0.45 + 0.85 * r(), H = 420 + 760 * (i / 26) + 90 * r(), R = 130 + 260 * Math.sin((i + 3) / 29 * Math.PI) * (0.7 + 0.5 * r()), ca = Math.cos(a), sa = Math.sin(a), L = 250 + 110 * r(), W = 74 + 28 * r();
    const stem: number[] = [], si: number[] = [], P = (t: number): Vec3 => [ca * R * t * t, 270 + (H - 270) * (1 - (1 - t) ** 1.7), sa * R * t * t];
    for (let k = 0; k <= 8; k++) { const p = P(k / 8), w = 6 - k * 0.4; for (let j = 0; j < 5; j++) { const b = j / 5 * 6.2832; stem.push(p[0] + Math.cos(b) * w, p[1], p[2] + Math.sin(b) * w); } }
    for (let k = 0; k < 8; k++) for (let j = 0; j < 5; j++) { const q = k * 5 + j, n = k * 5 + (j + 1) % 5; si.push(q, q + 5, n, n, q + 5, n + 5); }
    out.push([{ positions: new Float32Array(stem), indices: new Uint32Array(si) }, green[2]]);
    const pos: number[] = [], idx: number[] = [], tip = P(1), nx = 9, ny = 7;
    for (const side of [1, -1]) for (let u = 0; u <= nx; u++) for (let v = 0; v <= ny; v++) { const t = u / nx, w = (v / ny - 0.5) * 2, half = W * Math.sin(Math.PI * Math.min(1, t ** 0.75)) ** 0.8, along = L * t, droop = -L * 0.5 * t * t * (1.35 - el) + L * el * 0.5 * t, cup = 26 * w * w * Math.sin(Math.PI * t), lx = along, lz = w * half; pos.push(tip[0] + ca * lx - sa * lz, tip[1] + droop + cup + side * 0.8, tip[2] + sa * lx + ca * lz); }
    for (const [o, f] of [[0, 1], [(nx + 1) * (ny + 1), 0]]) for (let u = 0; u < nx; u++) for (let v = 0; v < ny; v++) { const q = o + u * (ny + 1) + v, b = q + 1, c = q + ny + 1, e = c + 1; if (f) idx.push(q, b, e, q, e, c); else idx.push(q, e, b, q, c, e); }
    out.push([{ positions: new Float32Array(pos), indices: new Uint32Array(idx) }, green[i % 3]]);
  }
  return out;
}
function shelf(): Bit[] {
  const w = 900, h = 1900, d = 300, t = 22, out: Bit[] = [], bb = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, m: Material): Bit => [softBox(x1 - x0, y1 - y0, z1 - z0, 2, [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], 0, 2), m];
  out.push(bb(-w / 2, -w / 2 + t, 0, h, -d / 2, d / 2, oak), bb(w / 2 - t, w / 2, 0, h, -d / 2, d / 2, oak), bb(-w / 2, w / 2, 0, h, -d / 2, -d / 2 + 8, oak));
  const cols = ['8f3d2e', 'd6cbb3', '2f4858', '5b7553', 'c98a3a', '3b3a3c', 'a9b4b0', '7a5a78'].map((c) => mat(c, 0.7, 3)); let s = 5; const r = () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) + 7 | 0) >>> 8) / 16777216;
  for (let k = 0; k < 6; k++) { const y = 60 + k * (h - 82) / 5; out.push(bb(-w / 2 + t, w / 2 - t, y, y + t, -d / 2, d / 2, oak)); if (k < 5) { let x = -w / 2 + t + 12; const stop = w / 2 - t - 30 - (k % 2 ? 260 : 80) * r(); while (x < stop) { const bw = 18 + 30 * r(), bh = 190 + 95 * r(), bd = 150 + 70 * r(); out.push(bb(x, x + bw, y + t, y + t + bh, d / 2 - 25 - bd, d / 2 - 25, cols[Math.floor(r() * 8)])); x += bw + 1.5; } } }
  return out;
}
const wrap = (kind: string, name: string, also: string[], w: number, d: number, h: number, clear: number, material: Material, bits: Bit[], extra: Partial<Piece> = {}): Piece => ({ kind, name, also, w, d, h, clear, material, mesh: join(...bits), ...extra });

export const CATALOGUE: Record<string, (color?: Material) => Piece> = {
  sofa: (c = cloth('5f7f86')) => wrap('sofa', 'Sofa', ['couch', 'settee'], 2100, 900, 800, 600, c, sofa(c, 2100, 3)),
  armchair: (c = cloth('c98142')) => wrap('armchair', 'Armchair', ['easy chair', 'lounge chair'], 860, 900, 800, 500, c, sofa(c, 860, 1)),
  'coffee table': (c = oak) => wrap('coffee table', 'Coffee table', ['low table'], 1000, 1000, 400, 300, c, [disc(500, 372, 400, c, 6), ...four(270, 270, (x, z) => leg(17, 26, 375, x, z, c)), [upright(tube(255, 285, 140, 156, 56, 3)), c], [softBox(230, 26, 170, 4, [-110, 413, 60]), mat('2f4858', 0.7, 3)], [softBox(200, 22, 150, 4, [-104, 437, 56]), mat('d6cbb3', 0.7, 3)], [shift(upright(lathe([[0, 0], [38, 0], [58, 60], [44, 130], [30, 150], [26, 150], [38, 128], [0, 20]], 40)), 170, 400, -90), mat('e9e4d8', 0.25)]]),
  'dining table': (c = walnut) => wrap('dining table', 'Dining table', ['table'], 1600, 850, 740, 700, c, [[softBox(1600, 32, 850, 12, [0, 724, 0]), c], [softBox(1400, 70, 650, 6, [0, 673, 0]), c], ...four(690, 325, (x, z) => leg(22, 34, 710, x, z, c))]),
  chair: (c = oak) => wrap('chair', 'Chair', ['dining chair', 'seat'], 460, 500, 800, 400, c, [[softBox(450, 34, 440, 14, [0, 452, 10], 4), c], ...four(185, 175, (x, z) => leg(12, 18, 440, x, z, c)), [softBox(430, 170, 24, 11, [0, 700, -215], 4), c], leg(13, 13, 300, -180, -212, c), leg(13, 13, 300, 180, -212, c)].map(([m, q], i): Bit => (i > 5 && i < 9 && i !== 6 ? [shift(m as Mesh, 0, 440, 0), q as Material] : [m as Mesh, q as Material]))),
  bookshelf: () => wrap('bookshelf', 'Bookshelf', ['bookcase', 'shelf', 'shelves', 'books'], 900, 300, 1900, 600, oak, shelf()),
  'floor lamp': () => wrap('floor lamp', 'Floor lamp', ['lamp', 'light', 'standing lamp'], 420, 420, 1560, 0, brass, [disc(140, 0, 18, black), [upright(cylinder(9, 16, 1330, 20)), brass], [upright(lathe([[150, 1220], [208, 1220], [150, 1560], [146, 1560], [203, 1224], [150, 1224]], 56)), { ...linen, lit: 0.22 }], [shift(upright(lathe([[0, 0], [38, 22], [46, 60], [30, 100], [0, 110]], 24)), 0, 1330, 0), { ...mat('fff1d6', 0.4), lit: 1 }]], { lamp: [0, 1400, 0] }),
  pendant: (c = mat('d9b13b', 0.35)) => wrap('pendant', 'Pendant lamp', ['ceiling lamp', 'ceiling light', 'hanging lamp'], 460, 460, 900, 0, c, [[upright(cylinder(5, 260, 900, 10)), black], [upright(lathe([[0, 262], [40, 262], [70, 220], [225, 40], [230, 0], [222, 0], [216, 38], [62, 206], [0, 214]], 64)), c], [shift(upright(lathe([[0, 0], [40, 20], [46, 56], [28, 92], [0, 98]], 24)), 0, 70, 0), { ...mat('fff1d6', 0.4), lit: 1 }]], { lamp: [0, 20, 0], hangs: true }),
  plant: () => wrap('plant', 'Plant', ['tree', 'pot plant', 'houseplant'], 640, 640, 1450, 0, pot, plant()),
  rug: (c = mat('b9a78c', 0.95, 7)) => wrap('rug', 'Rug', ['carpet', 'mat'], 2300, 1600, 12, 0, { ...c, pattern: 7 }, [[upright(extrude(roundRect(2300, 1600, 40), [], 0, 12)), { ...c, pattern: 7 }]], { flat: true }),
  sideboard: (c = walnut) => wrap('sideboard', 'Sideboard', ['cabinet', 'credenza', 'cupboard'], 1500, 420, 680, 600, c, [[softBox(1500, 500, 420, 8, [0, 430, 0]), c], ...[-1, 0, 1].map((k): Bit => [softBox(480, 460, 12, 4, [k * 490, 430, 212]), c]), ...[-1, 0, 1].map((k): Bit => [softBox(14, 90, 14, 6, [k * 490 + 200, 470, 226]), brass]), ...four(660, 150, (x, z) => leg(13, 20, 185, x, z, c))]),
  desk: (c = oak) => wrap('desk', 'Desk', ['work table', 'writing desk'], 1300, 650, 740, 800, c, [[softBox(1300, 30, 650, 8, [0, 725, 0]), c], [softBox(400, 130, 560, 6, [410, 645, 0]), c], ...four(590, 270, (x, z) => leg(18, 28, 712, x, z, c))]),
};
export const KINDS = Object.keys(CATALOGUE);
export { circle };
