import type { Assembly, Part } from '../geometry/types.ts';
import { readGlb } from './glb.ts';
import { paletteMaterial, read3mf, readObj, readStl, shellsOf } from './meshes.ts';

export const ACCEPT = ['.glb', '.stl', '.obj', '.3mf'];
const stem = (n: string) => n.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');

/** Load one file, or several files that share a coordinate system (a folder of STLs). */
export async function loadAssembly(files: { name: string; data: ArrayBuffer }[]): Promise<Assembly> {
  const parts: Part[] = [];
  for (const f of files) {
    const ext = f.name.toLowerCase().replace(/^.*\./, '.');
    let got: Part[];
    if (ext === '.glb') got = readGlb(f.data, stem(f.name)).parts;
    else if (ext === '.obj') got = readObj(new TextDecoder().decode(f.data));
    else if (ext === '.3mf') got = await read3mf(f.data);
    else if (ext === '.stl') {
      const mesh = readStl(f.data), shells = files.length > 1 ? [mesh] : shellsOf(mesh);
      got = shells.map((m, i) => ({ id: i, name: shells.length > 1 ? `Part ${i + 1}` : stem(f.name), mesh: m, material: paletteMaterial(i) }));
    } else if (ext === '.step' || ext === '.stp') throw new Error('STEP files need converting first. Export a .glb or .3mf from your CAD tool with one body per part.');
    else throw new Error(`Holodeck cannot read ${ext} files. Use ${ACCEPT.join(', ')}.`);
    parts.push(...got);
  }
  const solid = parts.filter((p) => p.mesh.indices.length >= 12);
  if (!solid.length) throw new Error('There is no solid geometry in this file.');
  solid.forEach((p, i) => { p.id = i; if (files.length > 1 || solid.length > 10) p.material ??= paletteMaterial(i); });
  const seen = new Map<string, number>();
  for (const p of solid) { const n = (seen.get(p.name) ?? 0) + 1; seen.set(p.name, n); if (n > 1) p.name = `${p.name} (${n})`; }
  return { name: files.length === 1 ? stem(files[0].name) : `${files.length} files`, parts: solid };
}
