import type { Vec3 } from '../geometry/math.ts';
import type { Mat4 } from '../core/mat4.ts';
import type { Item } from '../scene/types.ts';
import { gpuMesh, STRIDE } from './mesh.ts';
import { AO, BLUR, DOWN, FINISH, LIGHT, MAIN, PREPASS, RSM, SHADOW } from './shaders.ts';

export interface PanelLight { centre: Vec3; u: Vec3; v: Vec3; color: Vec3 }
export interface LampLight { at: Vec3; size: number; color: Vec3 }
export interface View {
  vp: Mat4; light: Mat4; lightRadius: number; eye: Vec3; time: number; width: number; height: number;
  sun: Vec3; sunColor: Vec3; soft: number; exposure: number; lo: Vec3; hi: Vec3;
  /** Reflectance of the box walls in the order -x, +x, -y, +y, -z, +z. `null` is an opening. */
  walls: (Vec3 | null)[]; /** Light from the viewer's own room, seen in reflections through an opening. */ beyond: Vec3; panels: PanelLight[]; lamps: LampLight[]; clip: [number, number, number, number]; accent: Vec3;
}
/** Extra GPU work a scene brings along, such as a fluid solver with its smoke. */
export interface Extra { compute?(enc: GPUCommandEncoder, stamp: () => GPUComputePassTimestampWrites | undefined): void; draw?(pass: GPURenderPassEncoder): void }

/** Colour format of the lit image. Set once at start: the compact format where the GPU can render to it. */
export let HDR: GPUTextureFormat = 'rgba16float';
export const DEPTH: GPUTextureFormat = 'depth32float', SAMPLES = 4;
const FRAME_BYTES = 832, PART_BYTES = 96, SHADOW_SIZE = 2048, PROBES: [number, number, number] = [16, 12, 12];
const VERTEX: GPUVertexBufferLayout = { arrayStride: STRIDE, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'snorm8x4' }, { shaderLocation: 2, offset: 16, format: 'unorm8x4' }, { shaderLocation: 3, offset: 20, format: 'unorm8x4' }] };

export class Renderer {
  device: GPUDevice; canvas: HTMLCanvasElement; frameLayout: GPUBindGroupLayout; frameGroup!: GPUBindGroup;
  /** Pixels rendered per CSS pixel. Lowered automatically when the GPU cannot keep up. */
  private recent: number[] = []; scale = 1; gpuMs = 0; triangles = 0; passMs: Record<string, number> = {};
  private ctx: GPUCanvasContext; private frameBuf: GPUBuffer; private partBuf: GPUBuffer; private vbuf: GPUBuffer | null = null; private ibuf: GPUBuffer | null = null;
  private draws: { first: number; count: number }[] = []; private p: Record<string, GPURenderPipeline> = {}; private light!: GPUComputePipeline; private lin: GPUSampler; private rep: GPUSampler; private noise: GPUTexture; private cmp: GPUSampler;
  private smap: GPUTexture; private rsm: GPUTexture[]; private rsmDepth: GPUTexture; private sh: GPUTexture[][]; private flip = 0; private lightGroups: GPUBindGroup[] = [];
  private t: Record<string, GPUTexture> = {}; private groups: Record<string, GPUBindGroup> = {}; private mainGroups: GPUBindGroup[] = []; private bloom: GPUTexture[] = [];
  private q: { set: GPUQuerySet; buf: GPUBuffer; read: GPUBuffer[]; busy: boolean[] } | null = null; private n = 0; private w = 0; private h = 0; private data = new Float32Array(FRAME_BYTES / 4);
  private uploaded: Item[] = [];

  static async create(canvas: HTMLCanvasElement): Promise<Renderer> {
    if (!navigator.gpu) throw new Error('This browser has no WebGPU. Use a current Chrome, Edge or Safari.');
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new Error('No graphics adapter is available. Check that hardware acceleration is on in the browser settings.');
    const device = await adapter.requestDevice({ requiredFeatures: (['timestamp-query', 'rg11b10ufloat-renderable'] as GPUFeatureName[]).filter((f) => adapter.features.has(f)) });
    HDR = device.features.has('rg11b10ufloat-renderable') ? 'rg11b10ufloat' : 'rgba16float';
    const r = new Renderer(device, canvas);
    device.pushErrorScope('validation');
    await r.pipelines();
    const e = await device.popErrorScope();
    if (e) throw new Error(`The renderer could not start: ${e.message}`);
    return r;
  }
  constructor(device: GPUDevice, canvas: HTMLCanvasElement) {
    this.device = device; this.canvas = canvas;
    this.ctx = canvas.getContext('webgpu') as unknown as GPUCanvasContext;
    this.ctx.configure({ device, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: 'opaque' });
    const U = GPUBufferUsage, T = GPUTextureUsage, V = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    this.frameBuf = device.createBuffer({ size: FRAME_BYTES, usage: U.UNIFORM | U.COPY_DST });
    this.partBuf = device.createBuffer({ size: PART_BYTES * 1024, usage: U.STORAGE | U.COPY_DST });
    this.frameLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: V | GPUShaderStage.COMPUTE, buffer: {} }, { binding: 1, visibility: V | GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } }] });
    this.frameGroup = device.createBindGroup({ layout: this.frameLayout, entries: [{ binding: 0, resource: { buffer: this.frameBuf } }, { binding: 1, resource: { buffer: this.partBuf } }] });
    this.lin = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' });
    this.rep = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat' });
    this.cmp = device.createSampler({ compare: 'less', magFilter: 'linear', minFilter: 'linear' });
    const tex = (size: number[], format: GPUTextureFormat, usage: number, dimension: GPUTextureDimension = '2d') => device.createTexture({ size, format, usage, dimension });
    this.smap = tex([SHADOW_SIZE, SHADOW_SIZE], DEPTH, T.RENDER_ATTACHMENT | T.TEXTURE_BINDING);
    this.rsm = (['rgba32float', 'rgba16float', 'rgba16float'] as const).map((f) => tex([64, 64], f, T.RENDER_ATTACHMENT | T.TEXTURE_BINDING));
    this.rsmDepth = tex([64, 64], DEPTH, T.RENDER_ATTACHMENT);
    this.sh = [0, 1].map(() => [0, 1, 2].map(() => tex(PROBES, 'rgba16float', T.STORAGE_BINDING | T.TEXTURE_BINDING, '3d')));
    this.noise = tex([32, 32, 32], 'rgba8unorm', T.TEXTURE_BINDING | T.COPY_DST, '3d');
    const grain = new Uint8Array(32 ** 3 * 4); let seed = 7; for (let i = 0; i < grain.length; i++) { seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0; grain[i] = (seed ^ (seed >>> 13)) & 255; }
    device.queue.writeTexture({ texture: this.noise }, grain, { bytesPerRow: 128, rowsPerImage: 32 }, [32, 32, 32]);
    if (device.features.has('timestamp-query')) this.q = { set: device.createQuerySet({ type: 'timestamp', count: 32 }), buf: device.createBuffer({ size: 256, usage: U.QUERY_RESOLVE | U.COPY_SRC }), read: [0, 1, 2].map(() => device.createBuffer({ size: 256, usage: U.COPY_DST | U.MAP_READ })), busy: [false, false, false] };
  }

  private async pipelines() {
    const d = this.device, F = GPUShaderStage.FRAGMENT, C = GPUShaderStage.COMPUTE;
    const mod = (code: string) => d.createShaderModule({ code });
    const tex = (binding: number, sampleType: GPUTextureSampleType = 'unfilterable-float', viewDimension: GPUTextureViewDimension = '2d', visibility: number = F) => ({ binding, visibility, texture: { sampleType, viewDimension } });
    const L = (entries: GPUBindGroupLayoutEntry[]) => d.createBindGroupLayout({ entries }), lay = (...l: GPUBindGroupLayout[]) => d.createPipelineLayout({ bindGroupLayouts: l });
    const smp = (binding: number, type: GPUSamplerBindingType = 'filtering', visibility: number = F) => ({ binding, visibility, sampler: { type } });
    const sh = (b: number, v: number) => [0, 1, 2].map((k) => tex(b + k, 'float', '3d', v));
    const Ls = {
      ao: L([tex(0), tex(1)]), light: L([tex(0, 'unfilterable-float', '2d', C), tex(1, 'unfilterable-float', '2d', C), tex(2, 'unfilterable-float', '2d', C), smp(3, 'filtering', C), ...sh(4, C), ...[7, 8, 9].map((binding) => ({ binding, visibility: C, storageTexture: { format: 'rgba16float' as const, viewDimension: '3d' as const } }))]),
      main: L([tex(0, 'depth'), smp(1, 'comparison'), smp(2), tex(3), tex(4), ...sh(5, F), tex(8, 'float', '3d'), smp(9)]), post: L([tex(0, 'float'), smp(1)]), fin: L([tex(0, 'float'), tex(1, 'float'), smp(2)]),
    };
    const world = lay(this.frameLayout), make = (name: string, o: GPURenderPipelineDescriptor) => d.createRenderPipelineAsync(o).then((p) => { this.p[name] = p; });
    const m = { shadow: mod(SHADOW), rsm: mod(RSM), pre: mod(PREPASS), ao: mod(AO), blur: mod(BLUR), main: mod(MAIN), down: mod(DOWN), fin: mod(FINISH) };
    const depth = (depthCompare: GPUCompareFunction): GPUDepthStencilState => ({ format: DEPTH, depthWriteEnabled: true, depthCompare });
    const full = (name: string, module: GPUShaderModule, layout: GPUPipelineLayout, format: GPUTextureFormat, entryPoint = 'fs', blend?: GPUBlendState) => make(name, { layout, vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint, targets: [{ format, blend }] } });
    await Promise.all([
      make('shadow', { layout: world, vertex: { module: m.shadow, buffers: [VERTEX] }, fragment: { module: m.shadow, targets: [] }, depthStencil: { ...depth('less'), depthBias: 1, depthBiasSlopeScale: 1.5 } }),
      make('rsm', { layout: world, vertex: { module: m.rsm, buffers: [VERTEX] }, fragment: { module: m.rsm, targets: [{ format: 'rgba32float' }, { format: 'rgba16float' }, { format: 'rgba16float' }] }, depthStencil: depth('less') }),
      make('pre', { layout: world, vertex: { module: m.pre, buffers: [VERTEX] }, fragment: { module: m.pre, targets: [{ format: 'r32float' }, { format: 'rgba16float' }] }, depthStencil: depth('greater') }),
      make('main', { layout: lay(this.frameLayout, Ls.main), vertex: { module: m.main, buffers: [VERTEX] }, fragment: { module: m.main, targets: [{ format: HDR }] }, depthStencil: depth('greater'), multisample: { count: SAMPLES } }),
      full('ao', m.ao, lay(this.frameLayout, Ls.ao), 'r8unorm'), full('blur', m.blur, lay(this.frameLayout, Ls.ao), 'r8unorm'),
      full('first', m.down, lay(Ls.post), HDR, 'first'), full('down', m.down, lay(Ls.post), HDR, 'down'), full('up', m.down, lay(Ls.post), HDR, 'up', { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: {} }),
      full('fin', m.fin, lay(this.frameLayout, Ls.fin), navigator.gpu.getPreferredCanvasFormat()),
      d.createComputePipelineAsync({ layout: lay(this.frameLayout, Ls.light), compute: { module: mod(LIGHT) } }).then((p) => { this.light = p; }),
    ]);
    this.layouts = Ls;
    this.lightGroups = [0, 1].map((k) => this.group(Ls.light, [...this.rsm.map((t) => t.createView()), this.lin, ...this.sh[k].map((t) => t.createView()), ...this.sh[1 - k].map((t) => t.createView())]));
  }
  private layouts!: Record<string, GPUBindGroupLayout>;
  private group(layout: GPUBindGroupLayout, res: GPUBindingResource[]) { return this.device.createBindGroup({ layout, entries: res.map((resource, binding) => ({ binding, resource })) }); }

  private resize() {
    const r = this.canvas.getBoundingClientRect(), w = Math.max(2, Math.round(r.width * this.scale)), h = Math.max(2, Math.round(r.height * this.scale));
    if (w === this.w && h === this.h) return;
    this.w = this.canvas.width = w; this.h = this.canvas.height = h;
    Object.values(this.t).concat(this.bloom).forEach((t) => t.destroy());
    const R = GPUTextureUsage.RENDER_ATTACHMENT, B = GPUTextureUsage.TEXTURE_BINDING, hw = (w + 1) >> 1, hh = (h + 1) >> 1;
    const tex = (w: number, h: number, format: GPUTextureFormat, usage = R | B, sampleCount = 1) => this.device.createTexture({ size: [Math.max(1, w), Math.max(1, h)], format, usage, sampleCount });
    this.t = { ms: tex(w, h, HDR, R, SAMPLES), msz: tex(w, h, DEPTH, R, SAMPLES), hdr: tex(w, h, HDR), z: tex(hw, hh, 'r32float'), nrm: tex(hw, hh, 'rgba16float'), hz: tex(hw, hh, DEPTH, R), ao0: tex(hw, hh, 'r8unorm'), ao: tex(hw, hh, 'r8unorm') };
    this.bloom = [1, 2, 3, 4, 5].map((k) => tex(w >> k, h >> k, HDR));
    const v = (t: GPUTexture) => t.createView(), L = this.layouts;
    this.groups = { ao: this.group(L.ao, [v(this.t.z), v(this.t.nrm)]), blur: this.group(L.ao, [v(this.t.z), v(this.t.ao0)]), first: this.group(L.post, [v(this.t.hdr), this.lin]), fin: this.group(L.fin, [v(this.t.hdr), v(this.bloom[0]), this.lin]) };
    this.bloom.forEach((b, i) => { this.groups[`b${i}`] = this.group(L.post, [v(b), this.lin]); });
    this.mainGroups = [0, 1].map((k) => this.group(L.main, [this.smap.createView(), this.cmp, this.lin, v(this.t.z), v(this.t.ao), ...this.sh[k].map(v), v(this.noise), this.rep]));
  }

  /** Uploads geometry when the list of items has changed. */
  private upload(items: Item[]) {
    if (items.length === this.uploaded.length && items.every((x, i) => x.mesh === this.uploaded[i].mesh && x.material === this.uploaded[i].material)) { this.uploaded = items.slice(); return; }
    const g = items.map((x) => gpuMesh(x.mesh, x.material)), vb = g.reduce((s, x) => s + x.vertices.byteLength, 0), ni = g.reduce((s, x) => s + x.indices.length, 0), V = new Uint8Array(vb), I = new Uint32Array(ni);
    let v = 0, i = 0;
    this.draws = g.map((x) => { V.set(new Uint8Array(x.vertices), v); const base = v / STRIDE; for (let k = 0; k < x.indices.length; k++) I[i + k] = x.indices[k] + base; const d = { first: i, count: x.indices.length }; v += x.vertices.byteLength; i += x.indices.length; return d; });
    this.vbuf?.destroy(); this.ibuf?.destroy();
    const buf = (data: Uint8Array | Uint32Array, usage: number) => { const b = this.device.createBuffer({ size: Math.max(16, data.byteLength), usage: usage | GPUBufferUsage.COPY_DST }); this.device.queue.writeBuffer(b, 0, data as BufferSource); return b; };
    this.vbuf = buf(V, GPUBufferUsage.VERTEX); this.ibuf = buf(I, GPUBufferUsage.INDEX); this.triangles = ni / 3; this.uploaded = items.slice();
  }

  frame(items: Item[], v: View, extra?: Extra): void {
    items = items.slice(0, 1024);
    this.resize(); this.upload(items);
    const d = this.data, put = (o: number, a: ArrayLike<number>) => d.set(a, o);
    d.fill(0);
    put(0, v.vp); put(16, v.light); put(32, [...v.eye, v.time, v.width, v.height, this.w, this.h, ...v.sun, v.soft, ...v.sunColor, v.exposure, ...v.lo, v.lamps.length, ...v.hi, v.panels.length, ...v.clip, ...v.accent, v.lightRadius]);
    v.walls.forEach((w, k) => put(64 + k * 4, w ? [...w, 1] : [...v.beyond, 0]));
    v.lamps.slice(0, 4).forEach((l, k) => put(88 + k * 8, [...l.at, l.size, ...l.color, 0]));
    v.panels.slice(0, 4).forEach((p, k) => put(120 + k * 16, [...p.centre, 0, ...p.u, 0, ...p.v, 0, ...p.color, 0]));
    this.device.queue.writeBuffer(this.frameBuf, 0, d);
    const parts = new Float32Array(items.length * PART_BYTES / 4);
    items.forEach((x, i) => { parts.set(x.m, i * 24); parts.set(x.tint ?? [0, 0, 0, 0], i * 24 + 16); parts.set([x.highlight ?? 0, x.solid ?? 1, x.cut ? 1 : 0, x.on ?? 0], i * 24 + 20); });
    this.device.queue.writeBuffer(this.partBuf, 0, parts);

    const enc = this.device.createCommandEncoder(), view = (t: GPUTexture) => t.createView(), slot = this.q ? this.n % 3 : 0, timed = this.q && !this.q.busy[slot];
    const draw = (p: GPURenderPassEncoder, name: string, pick: (x: Item) => boolean) => {
      p.setPipeline(this.p[name]); p.setBindGroup(0, this.frameGroup); p.setVertexBuffer(0, this.vbuf); p.setIndexBuffer(this.ibuf!, 'uint32');
      items.forEach((x, i) => { if (!x.hidden && pick(x)) p.drawIndexed(this.draws[i].count, 1, this.draws[i].first, 0, i); });
    };
    const color = (t: GPUTexture, clearValue: GPUColor = [0, 0, 0, 0], loadOp: GPULoadOp = 'clear') => ({ view: view(t), clearValue, loadOp, storeOp: 'store' as const }), z = (t: GPUTexture, depthClearValue: number, depthStoreOp: GPUStoreOp = 'store') => ({ view: view(t), depthClearValue, depthLoadOp: 'clear' as const, depthStoreOp });
    const names: string[] = [], stamp = (name: string) => { if (!timed || names.length > 15) return undefined; names.push(name); return { querySet: this.q!.set, beginningOfPassWriteIndex: names.length * 2 - 2, endOfPassWriteIndex: names.length * 2 - 1 }; };
    extra?.compute?.(enc, () => stamp('simulation'));
    let p = enc.beginRenderPass({ colorAttachments: [], depthStencilAttachment: z(this.smap, 1), timestampWrites: stamp('shadow') });
    draw(p, 'shadow', (x) => x.shadow !== false); p.end();
    p = enc.beginRenderPass({ colorAttachments: this.rsm.map((t) => color(t)), depthStencilAttachment: z(this.rsmDepth, 1, 'discard'), timestampWrites: stamp('bounce') }); draw(p, 'rsm', (x) => x.shadow !== false); p.end();
    const c = enc.beginComputePass({ timestampWrites: stamp('bounce') }); c.setPipeline(this.light); c.setBindGroup(0, this.frameGroup); c.setBindGroup(1, this.lightGroups[this.flip]); c.dispatchWorkgroups(...PROBES.map((k) => Math.ceil(k / 4)) as [number, number, number]); c.end(); this.flip = 1 - this.flip;
    p = enc.beginRenderPass({ colorAttachments: [color(this.t.z, [-1e4, 0, 0, 0]), color(this.t.nrm, [0, 0, 1, 0])], depthStencilAttachment: z(this.t.hz, 0, 'discard'), timestampWrites: stamp('depth') }); draw(p, 'pre', () => true); p.end();
    const pass = (name: string, group: string, t: GPUTexture, frame: boolean, load: GPULoadOp = 'clear') => { const q = enc.beginRenderPass({ colorAttachments: [color(t, [0, 0, 0, 1], load)], timestampWrites: stamp(name === 'ao' || name === 'blur' ? 'occlusion' : 'finish') }); q.setPipeline(this.p[name]); if (frame) q.setBindGroup(0, this.frameGroup); q.setBindGroup(frame ? 1 : 0, this.groups[group]); q.draw(3); q.end(); };
    pass('ao', 'ao', this.t.ao0, true); pass('blur', 'blur', this.t.ao, true);
    p = enc.beginRenderPass({ colorAttachments: [{ view: view(this.t.ms), resolveTarget: view(this.t.hdr), clearValue: [0.01, 0.01, 0.01, 1], loadOp: 'clear', storeOp: 'discard' }], depthStencilAttachment: z(this.t.msz, 0, 'discard'), timestampWrites: stamp('shading') });
    p.setBindGroup(1, this.mainGroups[this.flip]); draw(p, 'main', () => true); extra?.draw?.(p); p.end();
    pass('first', 'first', this.bloom[0], false);
    for (let k = 1; k < 5; k++) pass('down', `b${k - 1}`, this.bloom[k], false);
    for (let k = 4; k > 0; k--) pass('up', `b${k}`, this.bloom[k - 1], false, 'load');
    pass('fin', 'fin', this.ctx.getCurrentTexture(), true);
    if (timed) { enc.resolveQuerySet(this.q!.set, 0, names.length * 2, this.q!.buf, 0); enc.copyBufferToBuffer(this.q!.buf, 0, this.q!.read[slot], 0, 256); }
    this.device.queue.submit([enc.finish()]);
    if (timed) {
      const b = this.q!.read[slot], q = this.q!; q.busy[slot] = true;
      b.mapAsync(GPUMapMode.READ).then(() => {
        const t = new BigUint64Array(b.getMappedRange()).slice(); b.unmap(); q.busy[slot] = false;
        let lo = t[0], hi = t[0]; const sum: Record<string, number> = {};
        names.forEach((n, k) => { const [x, y] = [t[k * 2], t[k * 2 + 1]]; if (x < lo) lo = x; if (y > hi) hi = y; sum[n] = (sum[n] ?? 0) + Number(y - x) / 1e6; });
        const ms = Number(hi - lo) / 1e6; if (!(ms > 0 && ms < 500)) return;
        this.recent.push(ms); if (this.recent.length > 21) this.recent.shift(); this.gpuMs = [...this.recent].sort((a, b) => a - b)[this.recent.length >> 1]; for (const [n, v] of Object.entries(sum)) this.passMs[n] = (this.passMs[n] ?? v) + (v - (this.passMs[n] ?? v)) * 0.1;
      }, () => {});
    }
    this.n++;
  }
}
