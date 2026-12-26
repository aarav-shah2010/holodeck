import { COMMON } from './shaders.ts';
import { DEPTH, HDR, SAMPLES, type Extra, type Renderer } from './renderer.ts';

/**
 * Air flow in a box: lattice Boltzmann, D3Q19, on the GPU.
 * Collision is recursive-free regularised BGK with a Smagorinsky eddy viscosity, which stays stable where the plain
 * scheme does not. Solids use half-way bounce-back and their load is measured by momentum exchange.
 * Smoke is a set of streaklines: each filament joins particles released from one point, carried by the computed air.
 */
export interface FlowSize { nx: number; ny: number; nz: number }
export interface FlowLoad { drag: number; lift: number; side: number }
export const RAKE_Y = 34, RAKE_Z = 7;
const TRAIL = 176, LINES = RAKE_Y * RAKE_Z, Q = 19;

const LATTICE = /* wgsl */`
struct Sim { n: vec3u, steps: u32, u: f32, tau: f32, cs: f32, head: u32, lo: vec3f, cell: f32, release: u32, visible: f32, lead: f32, spare: f32 }
const C = array<vec3i, 19>(vec3i(0,0,0), vec3i(1,0,0),vec3i(-1,0,0),vec3i(0,1,0),vec3i(0,-1,0),vec3i(0,0,1),vec3i(0,0,-1), vec3i(1,1,0),vec3i(-1,-1,0),vec3i(1,-1,0),vec3i(-1,1,0), vec3i(1,0,1),vec3i(-1,0,-1),vec3i(1,0,-1),vec3i(-1,0,1), vec3i(0,1,1),vec3i(0,-1,-1),vec3i(0,1,-1),vec3i(0,-1,1));
const O = array<u32, 19>(0u, 2u,1u,4u,3u,6u,5u, 8u,7u,10u,9u,12u,11u,14u,13u,16u,15u,18u,17u);
fn wq(q: u32) -> f32 { if (q == 0u) { return 1.0 / 3.0; } if (q < 7u) { return 1.0 / 18.0; } return 1.0 / 36.0; }
// Populations are stored as the difference from rest, which keeps 32-bit rounding far below the flow.
fn feq(q: u32, rho: f32, u: vec3f) -> f32 { let e = dot(vec3f(C[q]), u) * 3.0; return wq(q) * (rho + (1.0 + rho) * (e + 0.5 * e * e - 1.5 * dot(u, u))); }
`;
const STEP = LATTICE + /* wgsl */`
@group(0) @binding(0) var<uniform> S: Sim;
@group(0) @binding(1) var<storage, read> a: array<f32>;
@group(0) @binding(2) var<storage, read_write> b: array<f32>;
@group(0) @binding(3) var<storage, read> solid: array<u32>;
@group(0) @binding(4) var<storage, read_write> load: array<atomic<i32>, 4>;
@group(0) @binding(5) var vel: texture_storage_3d<rgba16float, write>;
fn at(p: vec3i) -> u32 { return u32(p.x) + S.n.x * (u32(p.y) + S.n.y * u32(p.z)); }
@compute @workgroup_size(8, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= S.n)) { return; }
  let N = S.n.x * S.n.y * S.n.z; let p = vec3i(id); let i = at(p); let edge = vec3i(S.n) - 1;
  if (solid[i] != 0u) { for (var q = 0u; q < 19u; q++) { b[q * N + i] = 0.0; } textureStore(vel, id, vec4f(0.0, 0.0, 0.0, 1.0)); return; }
  var f: array<f32, 19>; var rho = 0.0; var m = vec3f(0.0);
  if (p.x == 0 || p.y == 0 || p.y == edge.y || p.z == 0 || p.z == edge.z || p.x == edge.x) {
    var u = vec3f(S.u, 0.0, 0.0);
    if (p.x == edge.x) { let j = at(vec3i(p.x - 1, p.y, p.z)); var r = 1.0; var v = vec3f(0.0); for (var q = 0u; q < 19u; q++) { let x = a[q * N + j]; r += x; v += x * vec3f(C[q]); } u = clamp(v / r, vec3f(-0.05, -0.15, -0.15), vec3f(0.25, 0.15, 0.15)); }
    for (var q = 0u; q < 19u; q++) { b[q * N + i] = feq(q, 0.0, u); }
    textureStore(vel, id, vec4f(u, 0.0)); return;
  }
  var hit = vec3f(0.0); var touched = false;
  for (var q = 0u; q < 19u; q++) {
    let s = at(p - C[q]);
    if (solid[s] != 0u) { let back = a[O[q] * N + i]; f[q] = back; hit += 2.0 * back * vec3f(C[O[q]]); touched = true; } else { f[q] = a[q * N + s]; }
    rho += f[q]; m += f[q] * vec3f(C[q]);
  }
  if (touched) { atomicAdd(&load[0], i32(hit.x * 4e5)); atomicAdd(&load[1], i32(hit.y * 4e5)); atomicAdd(&load[2], i32(hit.z * 4e5)); }
  rho = clamp(rho, -0.3, 0.3); var u = m / (1.0 + rho); let sp = length(u); if (sp > 0.28) { u *= 0.28 / sp; }
  // Second moment of the non-equilibrium part: the only part kept, and the local strain rate.
  var xx = 0.0; var yy = 0.0; var zz = 0.0; var xy = 0.0; var xz = 0.0; var yz = 0.0;
  for (var q = 0u; q < 19u; q++) { let d = f[q] - feq(q, rho, u); let c = vec3f(C[q]); xx += d * c.x * c.x; yy += d * c.y * c.y; zz += d * c.z * c.z; xy += d * c.x * c.y; xz += d * c.x * c.z; yz += d * c.y * c.z; }
  let mag = sqrt(2.0 * (xx * xx + yy * yy + zz * zz + 2.0 * (xy * xy + xz * xz + yz * yz)));
  let tau = 0.5 * (S.tau + sqrt(S.tau * S.tau + 18.0 * S.cs * mag / (1.0 + rho))); let k = 1.0 - 1.0 / tau; let tr = (xx + yy + zz) / 3.0;
  for (var q = 0u; q < 19u; q++) { let c = vec3f(C[q]);
    let pi = xx * c.x * c.x + yy * c.y * c.y + zz * c.z * c.z + 2.0 * (xy * c.x * c.y + xz * c.x * c.z + yz * c.y * c.z) - tr;
    b[q * N + i] = feq(q, rho, u) + k * wq(q) * 4.5 * pi; }
  textureStore(vel, id, vec4f(u, 0.0));
}`;
const SMOKE = LATTICE + /* wgsl */`
@group(0) @binding(0) var<uniform> S: Sim;
@group(0) @binding(1) var<storage, read_write> pts: array<vec4f>;
@group(0) @binding(2) var vel: texture_3d<f32>;
@group(0) @binding(3) var lin: sampler;
fn air(p: vec3f) -> vec4f { return textureSampleLevel(vel, lin, (p + 0.5) / vec3f(S.n), 0.0); }
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i >= arrayLength(&pts)) { return; }
  let line = i / ${TRAIL}u; let k = i % ${TRAIL}u;
  if (S.release == 1u && k == S.head) {
    let y = (f32(line % ${RAKE_Y}u) + 0.5) / ${RAKE_Y}.0; let z = (f32(line / ${RAKE_Y}u) + 0.5) / ${RAKE_Z}.0;
    pts[i] = vec4f(1.5, mix(0.14, 0.86, y) * f32(S.n.y - 1u), mix(0.12, 0.88, z) * f32(S.n.z - 1u), 1.0); return;
  }
  var p = pts[i]; if (p.w <= 0.0) { return; }
  let h = f32(S.steps); let u = air(p.xyz); let v = air(p.xyz + u.xyz * h * 0.5); p = vec4f(p.xyz + v.xyz * h, p.w);
  if (v.w > 0.6 || p.x > f32(S.n.x) - 2.0) { p.w = 0.0; } // reached a surface or left the tunnel
  pts[i] = p;
}`;
const DRAW = COMMON + LATTICE + /* wgsl */`
@group(1) @binding(0) var<uniform> K: Sim;
@group(1) @binding(1) var<storage, read> pts: array<vec4f>;
@group(1) @binding(2) var vel: texture_3d<f32>;
@group(1) @binding(3) var lin: sampler;
struct R { @builtin(position) pos: vec4f, @location(0) c: vec4f, @location(1) v: f32 }
fn world(p: vec3f) -> vec3f { return K.lo + (p + 0.5) * K.cell; }
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> R {
  var o: R; let line = ii / ${TRAIL - 1}u; let age = ii % ${TRAIL - 1}u; let base = line * ${TRAIL}u;
  let a = pts[base + (K.head + ${TRAIL}u - age) % ${TRAIL}u]; let b = pts[base + (K.head + ${TRAIL}u - age - 1u) % ${TRAIL}u];
  let gap = distance(a.xyz, b.xyz); o.pos = vec4f(0.0, 0.0, -2.0, 1.0);
  if (a.w <= 0.0 || b.w <= 0.0 || gap > 7.0) { return o; }
  let q = array<vec2f, 6>(vec2f(0, -1), vec2f(1, -1), vec2f(0, 1), vec2f(0, 1), vec2f(1, -1), vec2f(1, 1))[vi];
  let pa = world(a.xyz); let pb = world(b.xyz); let p = mix(pa, pb, q.x); let V = normalize(F.eye - p); let T = normalize(pb - pa + vec3f(1e-5, 0.0, 0.0));
  let W = normalize(cross(T, V)); let px = F.win.x / F.px.x * (F.eye.z - p.z) / F.eye.z; let half = max(0.24 * K.cell / 2.5, 0.7 * px);
  o.pos = F.vp * vec4f(p + W * q.y * half, 1.0); o.v = q.y;
  let u = textureSampleLevel(vel, lin, (mix(a.xyz, b.xyz, q.x) + 0.5) / vec3f(K.n), 0.0).xyz; let s = length(u) / max(K.u, 1e-3);
  // Slow air is blue, undisturbed air white, fast air amber.
  let col = mix(mix(vec3f(0.05, 0.20, 0.95), vec3f(0.62, 0.70, 0.78), smoothstep(0.25, 0.92, s)), vec3f(1.0, 0.36, 0.04), smoothstep(1.05, 1.38, s));
  let told = 0.30 + 0.70 * smoothstep(0.02, 0.28, abs(s - 1.0) + 0.6 * length(u.yz) / max(K.u, 1e-3)); // disturbed air stands out
  let L = F.sun; let tl = dot(T, L); let H = normalize(L + V); let th = dot(T, H); let light = 0.55 + 0.75 * sqrt(max(0.0, 1.0 - tl * tl)) + 0.6 * pow(sqrt(max(0.0, 1.0 - th * th)), 40.0);
  let fade = smoothstep(0.0, 6.0, f32(age)) * smoothstep(${TRAIL}.0, ${TRAIL - 30}.0, f32(age)) * (1.0 - smoothstep(3.0, 7.0, gap)) * smoothstep(f32(K.n.x) - 2.0, f32(K.n.x) * 0.80, a.x);
  o.c = vec4f(col * light * 0.8, fade * told * K.visible * 0.8); return o;
}
@fragment fn fs(r: R) -> @location(0) vec4f { let a = r.c.a * (1.0 - r.v * r.v * 0.7); return vec4f(r.c.rgb * a, a); }`;

export class Flow implements Extra {
  size: FlowSize; load: FlowLoad = { drag: 0, lift: 0, side: 0 }; speed = 0.07; viscosity = 0.0018; stepsPerFrame = 4; /** Smagorinsky constant squared, times a lattice factor. */ eddy = 0.026; visible = 1; origin: [number, number, number] = [0, 0, 0]; cell = 2.5; running = true; steps = 0;
  private d: GPUDevice; private r: Renderer; private sim: GPUBuffer; private f: GPUBuffer[]; private solid: GPUBuffer; private sum: GPUBuffer; private read: GPUBuffer; private busy = false; private vel: GPUTexture; private pts: GPUBuffer;
  private step: GPUComputePipeline; private move: GPUComputePipeline; private line: GPURenderPipeline; private gStep: GPUBindGroup[]; private gMove: GPUBindGroup; private gLine: GPUBindGroup; private side = 0; private head = 0; private tick = 0; private owed = 0;

  constructor(r: Renderer, size: FlowSize) {
    this.r = r; const d = this.d = r.device, U = GPUBufferUsage, N = size.nx * size.ny * size.nz; this.size = size;
    const buf = (size: number, usage: number) => d.createBuffer({ size, usage });
    this.sim = buf(64, U.UNIFORM | U.COPY_DST); this.f = [0, 1].map(() => buf(N * Q * 4, U.STORAGE | U.COPY_DST)); this.solid = buf(N * 4, U.STORAGE | U.COPY_DST);
    this.sum = buf(16, U.STORAGE | U.COPY_SRC | U.COPY_DST); this.read = buf(16, U.COPY_DST | U.MAP_READ); this.pts = buf(LINES * TRAIL * 16, U.STORAGE | U.COPY_DST);
    this.vel = d.createTexture({ size: [size.nx, size.ny, size.nz], dimension: '3d', format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
    const m = (code: string) => d.createShaderModule({ code }), lin = d.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    this.step = d.createComputePipeline({ layout: 'auto', compute: { module: m(STEP) } }); this.move = d.createComputePipeline({ layout: 'auto', compute: { module: m(SMOKE) } });
    const V = GPUShaderStage.VERTEX, L = d.createBindGroupLayout({ entries: [{ binding: 0, visibility: V, buffer: {} }, { binding: 1, visibility: V, buffer: { type: 'read-only-storage' } }, { binding: 2, visibility: V, texture: { viewDimension: '3d' } }, { binding: 3, visibility: V, sampler: {} }] }), draw = m(DRAW);
    const over: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' };
    this.line = d.createRenderPipeline({ layout: d.createPipelineLayout({ bindGroupLayouts: [r.frameLayout, L] }), vertex: { module: draw }, fragment: { module: draw, targets: [{ format: HDR, blend: { color: over, alpha: over } }] }, depthStencil: { format: DEPTH, depthWriteEnabled: false, depthCompare: 'greater' }, multisample: { count: SAMPLES } });
    const g = (layout: GPUBindGroupLayout, res: GPUBindingResource[]) => d.createBindGroup({ layout, entries: res.map((resource, binding) => ({ binding, resource })) }), b = (buffer: GPUBuffer) => ({ buffer }), v = this.vel.createView();
    this.gStep = [0, 1].map((k) => g(this.step.getBindGroupLayout(0), [b(this.sim), b(this.f[k]), b(this.f[1 - k]), b(this.solid), b(this.sum), v]));
    this.gMove = g(this.move.getBindGroupLayout(0), [b(this.sim), b(this.pts), v, lin]); this.gLine = g(L, [b(this.sim), b(this.pts), v, lin]); this.restart();
  }
  setSolid(mask: Uint32Array) { this.d.queue.writeBuffer(this.solid, 0, mask as BufferSource); }
  /** Starts from air already moving, with smoke already drawn out. Also the recovery path if the numbers ever go bad. */
  restart() {
    const { nx, ny, nz } = this.size, N = nx * ny * nz, f = new Float32Array(N * Q), u = this.speed, cx = [0, 1, -1, 0, 0, 0, 0, 1, -1, 1, -1, 1, -1, 1, -1, 0, 0, 0, 0];
    for (let q = 0; q < Q; q++) { const e = 3 * cx[q] * u; f.fill((q ? (q < 7 ? 1 / 18 : 1 / 36) : 1 / 3) * (e + 0.5 * e * e - 1.5 * u * u), q * N, (q + 1) * N); }
    for (const b of this.f) this.d.queue.writeBuffer(b, 0, f);
    const p = new Float32Array(LINES * TRAIL * 4);
    for (let l = 0; l < LINES; l++) for (let k = 0; k < TRAIL; k++) { const age = (this.head + TRAIL - k) % TRAIL, x = 1.5 + age * 0.75; p.set([x, (0.14 + 0.72 * ((l % RAKE_Y) + 0.5) / RAKE_Y) * (ny - 1), (0.12 + 0.76 * (Math.floor(l / RAKE_Y) + 0.5) / RAKE_Z) * (nz - 1), x < nx - 2 ? 1 : 0], (l * TRAIL + k) * 4); }
    this.d.queue.writeBuffer(this.pts, 0, p); this.load = { drag: 0, lift: 0, side: 0 }; this.steps = 0;
  }

  compute(enc: GPUCommandEncoder, stamp: () => GPUComputePassTimestampWrites | undefined = () => undefined) {
    const { nx, ny, nz } = this.size, n = this.running ? this.stepsPerFrame + (this.steps < 700 ? 4 : 0) : 0; // a head start, so the wake forms quickly
    // Filaments get a new particle about every 0.75 cells of travel.
    this.owed += n * this.speed; const release = this.owed >= 0.75 ? 1 : 0; if (release) { this.owed %= 0.75; this.head = (this.head + 1) % TRAIL; }
    const s = new ArrayBuffer(64), u = new Uint32Array(s), f = new Float32Array(s);
    u.set([nx, ny, nz, n]); f.set([this.speed, 0.5 + 3 * this.viscosity, this.eddy], 4); u[7] = this.head; f.set([...this.origin, this.cell], 8); u[12] = release; f[13] = this.visible;
    this.d.queue.writeBuffer(this.sim, 0, s);
    if (!n) return;
    const sample = !this.busy && this.tick++ % 6 === 0; if (sample) enc.clearBuffer(this.sum);
    const c = enc.beginComputePass({ timestampWrites: stamp() }); c.setPipeline(this.step);
    for (let i = 0; i < n; i++) { c.setBindGroup(0, this.gStep[this.side]); c.dispatchWorkgroups(Math.ceil(nx / 8), Math.ceil(ny / 4), Math.ceil(nz / 4)); this.side = 1 - this.side; }
    c.setPipeline(this.move); c.setBindGroup(0, this.gMove); c.dispatchWorkgroups(Math.ceil(LINES * TRAIL / 64)); c.end(); this.steps += n;
    if (sample) {
      this.busy = true; enc.copyBufferToBuffer(this.sum, 0, this.read, 0, 16);
      queueMicrotask(() => this.read.mapAsync(GPUMapMode.READ).then(() => {
        const v = Array.from(new Int32Array(this.read.getMappedRange()).slice(0, 3), (x) => x / 4e5 / n); this.read.unmap(); this.busy = false;
        const k = 0.12; this.load = { drag: this.load.drag + (v[0] - this.load.drag) * k, lift: this.load.lift + (v[1] - this.load.lift) * k, side: this.load.side + (v[2] - this.load.side) * k };
      }, () => { this.busy = false; }));
    }
  }
  draw(p: GPURenderPassEncoder) { if (this.visible <= 0) return; p.setPipeline(this.line); p.setBindGroup(0, this.r.frameGroup); p.setBindGroup(1, this.gLine); p.draw(6, LINES * (TRAIL - 1)); }
  destroy() { [this.sim, ...this.f, this.solid, this.sum, this.read, this.pts].forEach((b) => b.destroy()); this.vel.destroy(); }
}
