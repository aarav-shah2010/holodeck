import type { Material } from '../geometry/types.ts';
const m = (hex: string, metallic: number, roughness: number): Material => ({
  color: [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number], metallic, roughness,
});
export const FIN = {
  steel: m('c3c8cc', 1, 0.28), darkSteel: m('6d7379', 1, 0.36), blackOxide: m('35393d', 0.85, 0.42), alu: m('d5d8da', 1, 0.42),
  anodBlue: m('27549b', 0.8, 0.38), anodRed: m('b3322a', 0.8, 0.36), anodGraphite: m('4b5259', 0.75, 0.45), brass: m('d9ac55', 1, 0.3),
  bronze: m('b9794a', 1, 0.38), copper: m('d9803f', 1, 0.34), magnet: m('a9afb8', 1, 0.2), laminate: m('7e858b', 0.9, 0.5),
  pcb: m('14543f', 0.1, 0.45), chip: m('1d2023', 0, 0.5), gold: m('e8c05a', 1, 0.3), rubber: m('d8642a', 0, 0.7), polymer: m('e9e6dc', 0, 0.5),
  nylonDark: m('2c3136', 0, 0.62), glass: m('10161c', 0.1, 0.08), cell: m('3f76b5', 0.15, 0.42), foam: m('d9b23c', 0, 0.85), teal: m('2f8f8a', 0.1, 0.5),
};
