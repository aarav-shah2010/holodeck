import type { Vec3 } from './math.ts';

export interface Mesh {
  positions: Float32Array;
  indices: Uint32Array;
  /** Optional per-vertex surface: r, g, b, 255, metallic, roughness, 0, 0 (sRGB bytes). */
  surf?: Uint8Array;
}

export interface Material {
  color: Vec3; metallic: number; roughness: number;
  /** Procedural surface used by the renderer, see render/shaders.ts. */
  pattern?: number;
  /** Light given off always, and only while the part is switched on. */
  glow?: number; lit?: number;
}

export type PartKind = 'screw' | 'pin' | 'nut' | 'ring' | 'clip' | 'body';

export interface Part {
  id: number;
  name: string;
  mesh: Mesh;
  material: Material;
  /** The part can be flexed or pried past a small lip (circlip, snap fit). */
  flexible?: boolean;
}

export interface Assembly { name: string; parts: Part[] }

export interface PartInfo {
  kind: PartKind;
  volume: number;
  area: number;
  centroid: Vec3;
  min: Vec3;
  max: Vec3;
  /** Symmetry axis for turned parts, pointing from tip to head for screws. */
  axis: Vec3 | null;
  radius: number;
  length: number;
  /** Parts with the same signature are interchangeable. */
  signature: string;
}

/** One straight segment of motion. */
export interface Move { part: number; path: Vec3[] }

export interface Step {
  moves: Move[];
  /** free: verified collision-free. bundle: several parts leave as one unit. forced: a lip must be flexed or pried. */
  kind: 'free' | 'bundle' | 'forced';
  tool: 'driver' | 'hand' | 'pliers';
  dir: Vec3;
  /** For forced steps, the parts that hold on. */
  against?: number[];
}

export interface Plan {
  steps: Step[];
  /** Operations, with identical fasteners taken out together counted once. */
  operations: number;
  /** Individual part removals plus tool changes, following the step definition in EU 2023/1669. */
  euSteps: number;
  toolChanges: number;
  reorientations: number;
  target: number[] | null;
  complete: boolean;
}
