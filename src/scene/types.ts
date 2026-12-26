import type { Material, Mesh } from '../geometry/types.ts';
import type { Vec3 } from '../geometry/math.ts';
import type { Mat4, Quat } from '../core/mat4.ts';
import type { Extra, LampLight, PanelLight, Renderer } from '../render/renderer.ts';

/** One drawable thing. `m` places it in the physical world, in mm from the centre of the glass. */
export interface Item {
  id: number; name: string; mesh: Mesh; material: Material; m: Mat4;
  /** False for walls, floor and other surroundings that cannot be picked or addressed. */
  pick?: boolean; hidden?: boolean; shadow?: boolean; cut?: boolean;
  highlight?: number; solid?: number; on?: number; tint?: [number, number, number, number];
  /** Plain names people may use for it, besides its own. */
  also?: string[];
  about?: string;
}
export interface Param {
  key: string; label: string; min: number; max: number; step: number; value: number;
  /** How the value reads to a person. */
  show(v: number): string;
  /** Words that name this setting in a sentence. */
  words: string[];
  /** Eased towards rather than jumped to. */
  smooth?: number;
}
export interface Lighting { sun: Vec3; sunColor: Vec3; soft: number; exposure: number; panels: PanelLight[]; lamps: LampLight[]; beyond?: Vec3 }
export interface Box { lo: Vec3; hi: Vec3; walls: (Vec3 | null)[] }
export interface Fact { label: string; value: string; from: 'computed' | 'simulated' | 'design' }
export interface Size { w: number; h: number }
export interface Hold { move(at: Vec3, turn: number): void; end(): void }

export interface World {
  id: string; title: string; hint: string; examples: string[];
  items: Item[]; box: Box; light: Lighting; accent: Vec3;
  /** Text and controls sit on the glass, so they need to know whether what is behind is light or dark. */
  ink: 'light' | 'dark';
  params: Param[]; running: boolean; clip: [number, number, number, number];
  resize(s: Size): void;
  update(dt: number, t: number): void;
  facts(): Fact[];
  /** Take hold of an item at a point in space. */
  hold?(id: number, at: Vec3): Hold | null;
  /** Two hands pulling apart (1 is where they started), and turning like a wheel. */
  spread?(phase: 'start' | 'move' | 'end', ratio: number, turn: number): void;
  inspect(id: number | null): void; inspected: number | null;
  turn(axis: 'x' | 'y' | 'z', degrees: number): void;
  restore(ids?: number[]): void;
  /** Scene-specific operations, already validated for type. Returns an error message to refuse. */
  act?(op: { op: string; [k: string]: unknown }): string | null;
  snapshot(): unknown; revert(s: unknown): void;
  attach?(r: Renderer): Extra;
  set(key: string, v: number): void;
}
export const param = (key: string, label: string, min: number, max: number, value: number, show: (v: number) => string, words: string[], step = (max - min) / 100, smooth?: number): Param => ({ key, label, min, max, value, show, words, step, smooth });
export type { Quat };
