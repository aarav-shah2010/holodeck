/** Builds assets/models/pulley.glb, an original 18-part pulley block, so there is a model to import without looking for one. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { bearing, circle, extrude, lathe, map, move, polygon, tube, type P2 } from '../src/geometry/cad.ts';
import { FIN } from '../src/geometry/finishes.ts';
import type { Material, Mesh, Part } from '../src/geometry/types.ts';
import { writeGlb } from '../src/io/glb.ts';

const parts: Part[] = [], put = (name: string, mesh: Mesh, material: Material) => parts.push({ id: parts.length, name, material, mesh: map(mesh, (x, y, z) => [x, -z, y]) }); // stands upright, z up
const hull = (p: P2[]): P2[] => { const s = [...p].sort((a, b) => a[0] - b[0] || a[1] - b[1]), half = (q: P2[]) => { const o: P2[] = []; for (const c of q) { while (o.length > 1 && (o.at(-1)![0] - o.at(-2)![0]) * (c[1] - o.at(-2)![1]) - (o.at(-1)![1] - o.at(-2)![1]) * (c[0] - o.at(-2)![0]) <= 1e-9) o.pop(); o.push(c); } o.pop(); return o; }; return half(s).concat(half(s.reverse())); };
const at = [90, 210, 330].map((a): P2 => [38 * Math.cos(a * Math.PI / 180), 38 * Math.sin(a * Math.PI / 180)]), rev = (p: P2[]) => [...p].reverse();
const cheek = hull(at.flatMap(([x, y]) => circle(9, 40, x, y))), holes = [circle(6.1, 40), ...at.map(([x, y]) => circle(2.6, 24, x, y))];
const bolt = (r: number, a: number, b: number, hr: number, hh: number) => lathe([[0, a], [r - 0.4, a], [r, a + 0.4], [r, b], [hr, b], [hr, b + hh - 0.6], [hr - 0.6, b + hh], [hr * 0.55, b + hh], [hr * 0.55, b + hh * 0.4], [0, b + hh * 0.4]], 48);
put('Sheave', lathe([[11.1, -7], [16, -7], [16, -5], [24, -5], [24, -7], [30, -7], [30, -6], [23.5, 0], [30, 6], [30, 7], [24, 7], [24, 5], [16, 5], [16, 7], [11.1, 7]], 96), FIN.anodBlue);
put('Bearing', bearing(6.1, 11, -5, 5, FIN.steel, FIN.rubber), FIN.steel);
put('Front cheek', extrude(cheek, holes, 9, 12), FIN.alu); put('Back cheek', extrude(cheek, holes, -12, -9), FIN.alu);
put('Axle bolt', bolt(6, -21, 12.1, 10, 6), FIN.darkSteel); put('Axle nut', extrude(polygon(10.5, 6), [circle(6.1, 36)], -19, -12.1), FIN.steel);
at.forEach(([x, y], i) => { put(`Spacer ${i + 1}`, move(tube(2.6, 4.6, -8.9, 8.9, 36), [x, y, 0]), FIN.brass); put(`Cheek screw ${i + 1}`, move(bolt(2.5, -17, 12.1, 4.6, 4.5), [x, y, 0]), FIN.blackOxide); put(`Cheek nut ${i + 1}`, move(extrude(polygon(4.8, 6), [circle(2.6, 24)], -16, -12.1), [x, y, 0]), FIN.steel); });
put('Eye', extrude(hull([...circle(9, 40, 0, 38), ...circle(13, 48, 0, 60)]), [circle(4.8, 32, 0, 38), circle(7.5, 40, 0, 62)], -4, 4), FIN.anodRed);
put('Inner washer front', tube(6.2, 8.4, 5.1, 8.9, 40), FIN.brass); put('Inner washer back', tube(6.2, 8.4, -8.9, -5.1, 40), FIN.brass);
mkdirSync(new URL('../assets/models/', import.meta.url), { recursive: true });
const out = writeGlb({ name: 'pulley', parts }); writeFileSync(new URL('../assets/models/pulley.glb', import.meta.url), Buffer.from(out));
void rev; console.log(`assets/models/pulley.glb: ${parts.length} parts, ${(out.byteLength / 1024).toFixed(0)} kB`);
