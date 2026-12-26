import type { Assembly, Material, Mesh } from '../geometry/types.ts';
import { bearing, box, capScrew, circle, cylinder, deg, extrude, flipZ, gearOutline, join, lathe, move, sector, spin, torus, tube, type P2 } from '../geometry/cad.ts';
import { FIN } from '../geometry/finishes.ts';

/** Quasi-direct-drive robot joint: outrunner-style motor, single planetary stage, integrated driver. */
export function hubActuator(): Assembly {
  const parts: Assembly['parts'] = [];
  const put = (name: string, mesh: Mesh, material: Material, extra = {}) => { parts.push({ id: parts.length, name, mesh, material, ...extra }); };
  const ring = (n: number, r: number, f: (x: number, y: number, a: number, i: number) => void, phase = 0) => {
    for (let i = 0; i < n; i++) { const a = phase + (i / n) * Math.PI * 2; f(r * Math.cos(a), r * Math.sin(a), a, i); }
  };
  const holes = (n: number, r: number, d: number, phase = 0): P2[][] => { const h: P2[][] = []; ring(n, r, (x, y) => h.push(circle(d / 2, 20, x, y)), phase); return h; };

  // Housing: a tube with a web across the middle that separates motor from gears.
  const OUT = circle(45, 120), PH = deg(15);
  put('Housing', join(
    extrude(OUT, [circle(40, 120), ...holes(6, 42.5, 2.6, deg(30))], 0, 12), extrude(OUT, [circle(40, 120)], 12, 19),
    extrude(OUT, [circle(10.5, 60)], 19, 20), extrude(OUT, [circle(13, 60), ...holes(6, 34, 2.6, deg(30))], 20, 23),
    extrude(OUT, [circle(39, 120)], 23, 30),
    extrude(OUT, [circle(39, 120), ...holes(8, 42.5, 2.6, PH)], 30, 43),
    // Cooling ribs around the motor
    ...[4, 8, 12, 16].map((z) => tube(44.9, 47, z - 0.8, z + 0.8, 120)),
  ), FIN.anodGraphite);

  // Motor
  const slots = 12, tooth: P2[] = [];
  for (let i = 0; i < slots; i++) {
    const a = (i / slots) * Math.PI * 2, w = 3.1, p = (r: number, off: number): P2 => { const b = a + Math.asin(off / r); return [r * Math.cos(b), r * Math.sin(b)]; };
    tooth.push(p(35.5, -w), p(31.4, -w), p(31, -7), p(29.7, -7), p(29.7, -3.5), p(29.7, 0), p(29.7, 3.5), p(29.7, 7), p(31, 7), p(31.4, w), p(35.5, w));
  }
  const coils: [Mesh, Material][] = [];
  ring(slots, 33.5, (_x, _y, a) => {
    for (const s of [-1, 1]) coils.push([spin(box(31.7, 35.2, s > 0 ? 3.1 : -5.6, s > 0 ? 5.6 : -3.1, 2.6, 17.4), a), FIN.copper]);
    coils.push([spin(box(31.7, 35.2, -5.6, 5.6, 16.1, 17.7), a), FIN.copper], [spin(box(31.7, 35.2, -5.6, 5.6, 2.3, 3.9), a), FIN.copper]);
  });
  put('Stator', join([extrude(circle(39.85, 120), [tooth], 4, 16), FIN.laminate], ...coils), FIN.laminate);
  put('Rotor', join(
    lathe([[0, -7], [4.6, -7], [5, -6.6], [5, -5.9], [4.5, -5.9], [4.5, -5.1], [5, -5.1], [5, 0.3], [8, 0.3], [8, 8], [24, 8], [24, 4], [27, 4], [27, 16], [24, 16], [24, 11.5], [8, 11.5], [8, 19.4], [5, 19.4], [5, 33], [1.25, 33], [1.25, 25.4], [0, 25.4]], 96),
  ), FIN.steel);
  ring(14, 0, (_x, _y, a, i) => put(`Magnet ${i + 1}`, extrude(sector(27.05, 29.1, a - deg(11), a + deg(11), 8), [], 4.2, 15.8), FIN.magnet));
  put('Main bearing', bearing(5, 13, 20, 23, FIN.steel, FIN.nylonDark), FIN.steel);

  // Planetary stage: sun 18, planets 18, ring 54, module 1
  put('Sun gear', extrude(gearOutline(18, 1), [circle(5.03, 40)], 23.4, 33), FIN.brass);
  put('Sun retaining washer', tube(1.7, 7, 33, 34, 48), FIN.steel);
  put('Sun screw M3x8', move(capScrew(3, 8, 2, 2.75), [0, 0, 34]), FIN.blackOxide);
  put('Ring gear', extrude(circle(38.9, 120), [gearOutline(54, 1, 0, true), ...holes(6, 34, 3.2, deg(30))], 23, 33), FIN.steel);
  ring(6, 34, (x, y, _a, i) => put(`Ring gear screw ${i + 1}`, move(capScrew(3, 12.6, 2.4, 2.7), [x, y, 33]), FIN.blackOxide), deg(30));
  ring(4, 18, (x, y, _a, i) => {
    put(`Planet gear ${i + 1}`, move(extrude(gearOutline(18, 1, deg(10)), [circle(4.05, 32)], 24, 33), [x, y, 0]), FIN.steel);
    put(`Planet bushing ${i + 1}`, move(tube(2.55, 4, 24, 33.4, 32), [x, y, 0]), FIN.bronze);
    put(`Planet pin ${i + 1}`, move(cylinder(2.5, 23.6, 40, 32, 0.3), [x, y, 0]), FIN.darkSteel);
  });
  put('Planet carrier', join(
    extrude(circle(25.5, 96), [circle(5.5, 40), ...holes(4, 18, 5.04), ...holes(4, 13.5, 4.2, deg(45))], 37, 42),
    extrude(circle(16, 72), [circle(5.5, 40), ...holes(6, 11, 2.6)], 42, 54),
  ), FIN.alu);
  put('Case O-ring', torus(39.95, 0.68, 43.7), FIN.rubber);
  put('Output cover', join(
    extrude(OUT, [circle(40.7, 120), ...holes(8, 42.5, 3.3, PH)], 43, 44.4), extrude(OUT, [circle(27, 96), ...holes(8, 42.5, 3.3, PH)], 44.4, 46), extrude(OUT, [circle(24, 96), ...holes(8, 42.5, 3.3, PH)], 46, 47),
    extrude(circle(38, 96), [circle(24, 96), ...holes(6, 30, 1.6)], 47, 51),
  ), FIN.anodBlue);
  ring(8, 42.5, (x, y, _a, i) => put(`Cover screw ${i + 1}`, move(capScrew(3, 14), [x, y, 47]), FIN.steel), PH);
  put('Output bearing', bearing(16, 24, 46, 51, FIN.steel, FIN.nylonDark), FIN.steel);
  put('Bearing retainer', extrude(circle(33.5, 96), [circle(21.5, 96), ...holes(6, 30, 2.4)], 51, 52.5), FIN.anodRed);
  ring(6, 30, (x, y, _a, i) => put(`Retainer screw ${i + 1}`, move(capScrew(2, 5, 1.3, 1.9), [x, y, 52.5]), FIN.steel));
  put('Output flange', extrude(circle(34, 96), [circle(7, 48), ...holes(6, 11, 3.3), ...holes(6, 27.5, 4.2, deg(30))], 54, 58), FIN.alu);
  ring(6, 11, (x, y, _a, i) => put(`Flange screw ${i + 1}`, move(capScrew(3, 12), [x, y, 58]), FIN.blackOxide));

  // Electronics end
  put('Back plate', join(
    extrude(OUT, [circle(11, 60), ...holes(6, 42.5, 3.3, deg(30))], -5, 0),
    ...[0, 1, 2, 3].map((k) => { const a = deg(45 + k * 90); return move(extrude(circle(2.6, 24), [circle(0.8, 16)], -9, -5), [30 * Math.cos(a), 30 * Math.sin(a), 0]); }),
  ), FIN.alu);
  put('Tail bearing', bearing(5.02, 11, -5, 0, FIN.steel, FIN.nylonDark), FIN.steel);
  put('Shaft circlip', extrude(sector(4.55, 6.6, deg(25), deg(335), 40), [], -5.85, -5.15), FIN.darkSteel, { flexible: true });
  put('Encoder magnet', cylinder(3, -9, -7, 32, 0.2), FIN.magnet);
  const chips: [Mesh, Material][] = [];
  const chip = (x: number, y: number, w: number, h: number, z: number, m = FIN.chip) => chips.push([box(x - w / 2, x + w / 2, y - h / 2, y + h / 2, -10.6 - z, -10.6), m]);
  chip(0, 0, 5, 5, 1); chip(-14, 8, 10, 10, 1.2); chip(12, -12, 7, 7, 1); chip(0, 22, 6, 9, 1.8, FIN.nylonDark);
  for (let i = 0; i < 6; i++) { const a = deg(200 + i * 22); chip(23 * Math.cos(a), 23 * Math.sin(a), 4.4, 4.4, 1.1); }
  for (let i = 0; i < 9; i++) chip(-22 + (i % 3) * 3, -4 - Math.floor(i / 3) * 3, 1.6, 0.9, 0.7, FIN.gold);
  chips.push([box(28, 43.5, -8, 8, -17, -10.6), FIN.gold], [box(43.5, 45, -7, 7, -16.4, -11.2), FIN.nylonDark]);
  put('Driver board', join([extrude(circle(36, 96), holes(4, 30, 2.4, deg(45)), -10.6, -9), FIN.pcb], ...chips), FIN.pcb);
  ring(4, 30, (x, y, _a, i) => put(`Board screw ${i + 1}`, flipZ(move(capScrew(2, 5, 1.4, 1.9), [x, -y, 0]), -10.6 / 2), FIN.brass), deg(45));
  const gap = deg(12), wall = sector(37.5, 45, gap, Math.PI * 2 - gap, 110);
  put('End cap', join(extrude(OUT, holes(6, 42.5, 3.3, deg(30)), -22, -19.5), extrude(wall, holes(6, 42.5, 3.3, deg(30)), -19.5, -5)), FIN.anodGraphite);
  return { name: 'Hub actuator', parts: finishScrews(parts) };

  function finishScrews(ps: Assembly['parts']) {
    // Long screws clamp the end cap and back plate to the housing.
    for (let i = 0; i < 6; i++) {
      const a = deg(30 + i * 60), x = 42.5 * Math.cos(a), y = 42.5 * Math.sin(a);
      ps.push({ id: ps.length, name: `Case screw ${i + 1}`, mesh: flipZ(move(capScrew(3, 30), [x, -y, 0]), -11), material: FIN.steel });
    }
    return ps;
  }
}
