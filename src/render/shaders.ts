export const COMMON = /* wgsl */`
struct Lamp { pos: vec3f, size: f32, color: vec3f, pad: f32 }
struct Panel { c: vec3f, pad0: f32, u: vec3f, pad1: f32, v: vec3f, pad2: f32, color: vec3f, pad3: f32 }
struct Frame {
  vp: mat4x4f, light: mat4x4f,
  eye: vec3f, time: f32,
  win: vec2f, px: vec2f,
  sun: vec3f, soft: f32,
  sunColor: vec3f, exposure: f32,
  lo: vec3f, lamps: f32,
  hi: vec3f, panels: f32,
  clip: vec4f,
  accent: vec3f, lightR: f32,
  wall: array<vec4f, 6>,
  lamp: array<Lamp, 4>,
  panel: array<Panel, 4>,
}
struct Part { m: mat4x4f, tint: vec4f, state: vec4f } // state: highlight, solidity, clipped, glow
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var<storage, read> parts: array<Part>;
struct V { @location(0) p: vec3f, @location(1) n: vec4f, @location(2) col: vec4f, @location(3) surf: vec4f, @builtin(instance_index) i: u32 }
struct S { @builtin(position) pos: vec4f, @location(0) w: vec3f, @location(1) n: vec3f, @location(2) col: vec4f, @location(3) surf: vec4f, @location(4) l: vec3f, @location(5) ln: vec3f, @location(6) @interpolate(flat) i: u32 }
fn ign(p: vec2f) -> f32 { return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715)))); }
fn cut(w: vec3f, i: u32) -> bool { return parts[i].state.z > 0.5 && dot(w, F.clip.xyz) > F.clip.w; }
// Where a cut runs through two touching parts, the inside of one and the outside of the other lie at the same depth and would flicker.
// Moving the inside a little toward the eye along the sight line decides it, without moving anything on screen.
fn settle(w: vec3f, n: vec3f, i: u32) -> vec3f { let d = F.eye - w; return w + normalize(d) * select(0.0, 0.3, parts[i].state.z > 0.5 && F.clip.w < 1e5 && dot(n, d) < 0.0); }
`;

const PROBES = /* wgsl */`
fn probeUv(p: vec3f) -> vec3f { return clamp((p - F.lo) / (F.hi - F.lo), vec3f(0.0), vec3f(1.0)); }
fn irradiance(p: vec3f, n: vec3f) -> vec3f {
  let t = probeUv(p);
  let r = textureSampleLevel(shR, lin, t, 0.0); let g = textureSampleLevel(shG, lin, t, 0.0); let b = textureSampleLevel(shB, lin, t, 0.0);
  let k = vec4f(0.5 * n, 0.25);
  return max(vec3f(dot(r, k), dot(g, k), dot(b, k)), 0.06 * vec3f(r.w, g.w, b.w));
}`;

export const SHADOW = COMMON + /* wgsl */`
struct O { @builtin(position) pos: vec4f, @location(0) w: vec3f, @location(1) @interpolate(flat) i: u32 }
@vertex fn vs(v: V) -> O { var o: O; o.w = (parts[v.i].m * vec4f(v.p, 1.0)).xyz; o.pos = F.light * vec4f(o.w, 1.0); o.i = v.i; return o; }
@fragment fn fs(o: O) { if (cut(o.w, o.i) || parts[o.i].state.y < 0.6) { discard; } }
`;

export const RSM = COMMON + /* wgsl */`
struct R { @location(0) p: vec4f, @location(1) n: vec4f, @location(2) c: vec4f }
@vertex fn vs(v: V) -> S { var o: S; let m = parts[v.i].m; o.w = (m * vec4f(v.p, 1.0)).xyz; o.n = (m * vec4f(v.n.xyz, 0.0)).xyz; o.col = v.col; o.surf = v.surf; o.l = v.p; o.ln = v.n.xyz; o.i = v.i; o.pos = F.light * vec4f(o.w, 1.0); return o; }
@fragment fn fs(s: S) -> R { if (cut(s.w, s.i)) { discard; } let n = normalize(s.n); let c = pow(s.col.rgb, vec3f(2.2)); let q = parts[s.i].tint; return R(vec4f(s.w, 1.0), vec4f(n, 0.0), vec4f(mix(c, q.rgb, q.a) * saturate(dot(n, F.sun)), 1.0)); }
`;

export const PREPASS = COMMON + /* wgsl */`
struct R { @location(0) z: f32, @location(1) n: vec4f }
@vertex fn vs(v: V) -> S { var o: S; let m = parts[v.i].m; o.w = (m * vec4f(v.p, 1.0)).xyz; o.n = (m * vec4f(v.n.xyz, 0.0)).xyz; o.col = v.col; o.surf = v.surf; o.l = v.p; o.ln = v.n.xyz; o.i = v.i; o.pos = F.vp * vec4f(settle(o.w, o.n, v.i), 1.0); return o; }
@fragment fn fs(s: S, @builtin(front_facing) front: bool) -> R {
  if (cut(s.w, s.i) || parts[s.i].state.y < 0.6) { discard; }
  return R(s.w.z, vec4f(select(F.clip.xyz, normalize(s.n), front || parts[s.i].state.z < 0.5), 1.0));
}`;

const FULL = /* wgsl */`
struct Q { @builtin(position) pos: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> Q { let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); var o: Q; o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0); o.uv = vec2f(p.x, 1.0 - p.y); return o; }
`;

/** Scalable ambient obscurance in world units. The world point is rebuilt from the sight line through the glass. */
export const AO = COMMON + FULL + /* wgsl */`
@group(1) @binding(0) var zt: texture_2d<f32>;
@group(1) @binding(1) var nt: texture_2d<f32>;
fn at(p: vec2i, d: vec2f) -> vec4f {
  let q = clamp(p, vec2i(0), vec2i(d) - 1); let z = textureLoad(zt, q, 0).x;
  let w = vec3f(((vec2f(q) + 0.5) / d - 0.5) * vec2f(1.0, -1.0) * F.win, 0.0);
  return vec4f(F.eye + (w - F.eye) * (F.eye.z - z) / F.eye.z, z);
}
@fragment fn fs(q: Q) -> @location(0) f32 {
  let d = vec2f(textureDimensions(zt)); let c = vec2i(q.pos.xy); let P = at(c, d);
  if (P.w < -5000.0) { return 1.0; }
  let n = textureLoad(nt, c, 0).xyz; let phi = ign(q.pos.xy) * 6.2831853; var sum = 0.0;
  for (var pass_ = 0; pass_ < 2; pass_++) {
    let R = select(9.0, 34.0, pass_ == 1); let rpx = R / F.win.x * d.x * F.eye.z / (F.eye.z - P.z);
    var s = 0.0;
    for (var i = 0; i < 9; i++) {
      let a = (f32(i) + 0.5) / 9.0; let t = phi + f32(i) * 2.399963; let v = at(c + vec2i(vec2f(cos(t), sin(t)) * a * rpx), d).xyz - P.xyz;
      let vv = dot(v, v); let f = max(0.0, R * R - vv) / (R * R); s += f * f * max(0.0, dot(v, n) - 0.02 * R) / (sqrt(vv) + 0.04 * R);
    }
    sum += s / 9.0 * 1.9;
  }
  return saturate(1.0 - sum);
}`;
export const BLUR = COMMON + FULL + /* wgsl */`
@group(1) @binding(0) var zt: texture_2d<f32>;
@group(1) @binding(1) var at: texture_2d<f32>;
@fragment fn fs(q: Q) -> @location(0) f32 {
  let d = vec2i(textureDimensions(zt)); let c = vec2i(q.pos.xy); let z = textureLoad(zt, c, 0).x; var s = 0.0; var w = 0.0;
  for (var y = -2; y <= 2; y++) { for (var x = -2; x <= 2; x++) { let p = clamp(c + vec2i(x, y), vec2i(0), d - 1); let k = exp(-abs(textureLoad(zt, p, 0).x - z) * 0.35); s += textureLoad(at, p, 0).x * k; w += k; } }
  return s / w;
}`;

/** One pass of light transport into a grid of directional probes: sunlit surfaces, windows and panels, lamps, and the walls' own bounce. */
export const LIGHT = COMMON + /* wgsl */`
@group(1) @binding(0) var pt: texture_2d<f32>;
@group(1) @binding(1) var nt: texture_2d<f32>;
@group(1) @binding(2) var ct: texture_2d<f32>;
@group(1) @binding(3) var lin: sampler;
@group(1) @binding(4) var shR: texture_3d<f32>;
@group(1) @binding(5) var shG: texture_3d<f32>;
@group(1) @binding(6) var shB: texture_3d<f32>;
@group(1) @binding(7) var oR: texture_storage_3d<rgba16float, write>;
@group(1) @binding(8) var oG: texture_storage_3d<rgba16float, write>;
@group(1) @binding(9) var oB: texture_storage_3d<rgba16float, write>;
${PROBES}
var<private> r: vec4f; var<private> g: vec4f; var<private> b: vec4f;
fn put(P: vec3f, q: vec3f, n: vec3f, flux: vec3f, eps: f32) {
  let v = q - P; let d2 = dot(v, v); let d = v / sqrt(d2 + 1e-4); let w = flux * max(0.0, -dot(n, d)) / max(d2, eps);
  r += vec4f(d, 1.0) * w.r; g += vec4f(d, 1.0) * w.g; b += vec4f(d, 1.0) * w.b;
}
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let dim = textureDimensions(oR); if (any(id >= dim)) { return; }
  let size = F.hi - F.lo; let P = F.lo + size * (vec3f(id) + 0.5) / vec3f(dim); let cell = size / vec3f(dim); let eps = dot(cell, cell) * 0.6;
  let step = 2.0 * F.lightR / 64.0; let area = step * step / 3.14159;
  for (var y = 0; y < 64; y += 2) { for (var x = (y / 2) % 2; x < 64; x += 2) {
    let c = textureLoad(ct, vec2i(x, y), 0); if (c.a < 0.5) { continue; }
    let n = textureLoad(nt, vec2i(x, y), 0).xyz;
    // c already holds albedo times cosine; dividing by it gives the lit area of this texel.
    put(P, textureLoad(pt, vec2i(x, y), 0).xyz, n, c.rgb * F.sunColor * area * 4.0 / max(0.15, dot(n, F.sun)), eps);
  } }
  for (var i = 0; i < i32(F.panels); i++) { let q = F.panel[i]; let nn = cross(q.u, q.v); let a = length(nn) * 4.0;
    for (var k = 0; k < 16; k++) { let s = (vec2f(f32(k % 4), f32(k / 4)) + 0.5) / 2.0 - 1.0; put(P, q.c + q.u * s.x + q.v * s.y, normalize(nn), q.color * a / 16.0, eps); } }
  for (var f = 0; f < 6; f++) {
    let ax = f / 2; let hiSide = f % 2 == 1; var n = vec3f(0.0); n[ax] = select(1.0, -1.0, hiSide); let u = (ax + 1) % 3; let v = (ax + 2) % 3; let A = size[u] * size[v] / 25.0 / 3.14159;
    if (F.wall[f].a < 0.5) { continue; }
    for (var k = 0; k < 25; k++) {
      var q = F.lo; q[ax] = select(F.lo[ax], F.hi[ax], hiSide); q[u] = F.lo[u] + size[u] * (f32(k % 5) + 0.5) / 5.0; q[v] = F.lo[v] + size[v] * (f32(k / 5) + 0.5) / 5.0;
      var e = irradiance(q + n * 2.0, n);
      for (var l = 0; l < i32(F.lamps); l++) { let w = F.lamp[l].pos - q; let d2 = dot(w, w); e += F.lamp[l].color * max(0.0, dot(n, w)) / (sqrt(d2) * max(d2, 100.0)); }
      put(P, q, n, F.wall[f].rgb * e * A, eps);
    }
  }
  textureStore(oR, id, r); textureStore(oG, id, g); textureStore(oB, id, b);
}`;

export const MAIN = COMMON + /* wgsl */`
@group(1) @binding(0) var smap: texture_depth_2d;
@group(1) @binding(1) var cmp: sampler_comparison;
@group(1) @binding(2) var lin: sampler;
@group(1) @binding(3) var zt: texture_2d<f32>;
@group(1) @binding(4) var aot: texture_2d<f32>;
@group(1) @binding(5) var shR: texture_3d<f32>;
@group(1) @binding(6) var shG: texture_3d<f32>;
@group(1) @binding(7) var shB: texture_3d<f32>;
@group(1) @binding(8) var nz: texture_3d<f32>;
@group(1) @binding(9) var rep: sampler;
${PROBES}
@vertex fn vs(v: V) -> S { var o: S; let m = parts[v.i].m; o.w = (m * vec4f(v.p, 1.0)).xyz; o.n = (m * vec4f(v.n.xyz, 0.0)).xyz; o.col = v.col; o.surf = v.surf; o.l = v.p; o.ln = v.n.xyz; o.i = v.i; o.pos = F.vp * vec4f(settle(o.w, o.n, v.i), 1.0); return o; }

fn h3(p: vec3f) -> f32 { var q = fract(p * 0.1031); q += dot(q, q.zyx + 31.32); return fract((q.x + q.y) * q.z); }
fn noise(p: vec3f) -> f32 { return textureSampleLevel(nz, rep, p / 32.0, 0.0).x; }
fn noise3(p: vec3f) -> vec3f { return textureSampleLevel(nz, rep, p / 32.0, 0.0).yzw - 0.5; }
fn fbm(p: vec3f) -> f32 { return noise(p) * 0.5 + noise(p * 2.03 + 7.1) * 0.25 + noise(p * 4.1 + 3.3) * 0.125 + 0.0625; }

struct Mat { alb: vec3f, rough: f32, metal: f32, bump: vec3f }
fn wood(p: vec3f, a: vec3f) -> vec2f { // p.x runs along the grain; returns tone, roughness offset
  let q = p * vec3f(0.0035, 0.045, 0.045); let w = fbm(q + a); let ring = 0.5 + 0.5 * sin((q.y + q.z) * 5.0 + w * 9.0 + a.x * 3.0);
  let fine = noise(p * vec3f(0.02, 0.9, 0.9)); return vec2f(0.72 + 0.32 * ring * w * 1.6 + 0.12 * (fine - 0.5), (fine - 0.5) * 0.16);
}
fn material(s: S, n: vec3f) -> Mat {
  var m: Mat; m.alb = pow(s.col.rgb, vec3f(2.2)); m.metal = s.col.a; m.rough = s.surf.x; m.bump = vec3f(0.0);
  let id = i32(s.surf.y * 255.0 + 0.5); let p = s.l; let an = abs(s.ln); let fw = length(fwidth(p));
  let uv = select(select(p.xy, p.xz, an.y > max(an.x, an.z)), p.yz, an.x > max(an.y, an.z)); let fuv = fwidth(uv);
  if (id == 1) { // boards, laid along x
    let bw = 145.0; let row = floor(p.z / bw); let len = 1700.0; let off = h3(vec3f(row, 3.0, 1.0)) * len; let col = floor((p.x + off) / len); let k = h3(vec3f(row, col, 9.0));
    let t = wood(p, vec3f(k * 40.0, row * 7.0, k * 13.0)); m.alb *= t.x * (0.82 + 0.36 * k); m.rough += t.y + 0.05;
    let e = min(abs(fract(p.z / bw) - 0.5), 1.0); let gz = (0.5 - e) * bw; let gx = (0.5 - abs(fract((p.x + off) / len) - 0.5)) * len;
    let g = 1.0 - smoothstep(0.6, 1.2 + fw * 1.5, min(gz, gx)); m.alb *= 1.0 - 0.65 * g * min(1.0, 3.0 / (fw + 1.0));
  } else if (id == 2) { // woven cloth
    let w = sin(uv.x * 1.6) * sin(uv.y * 1.6); let f = exp(-fw * 0.9); m.alb *= 1.0 + f * 0.16 * w + 0.12 * (fbm(p * 0.02) - 0.5) + 0.1 * (noise(p * 0.35) - 0.5); m.rough = 0.92; m.bump = noise3(p * 0.7) * 0.25 * exp(-fw * 0.3);
  } else if (id == 3) { let t = fbm(p * 0.006) - 0.5; m.alb *= 1.0 + 0.06 * t; m.bump = noise3(p * 0.05) * 0.05;
  } else if (id == 4) { // measuring grid: 10 mm fine, 50 mm bold
    let a = abs(fract(uv / 10.0 + 0.5) - 0.5) * 10.0; let b = abs(fract(uv / 50.0 + 0.5) - 0.5) * 50.0; let aa = fuv + 0.02;
    let l = max(1.0 - smoothstep(0.08, 0.08 + aa.x * 1.5, a.x), 1.0 - smoothstep(0.08, 0.08 + aa.y * 1.5, a.y)) * 0.35; let L = max(1.0 - smoothstep(0.3, 0.3 + aa.x * 1.5, b.x), 1.0 - smoothstep(0.3, 0.3 + aa.y * 1.5, b.y));
    m.alb = mix(m.alb * (0.93 + 0.14 * noise(p * 0.8)), vec3f(0.52, 0.62, 0.36), max(l, L * 0.85));
  } else if (id == 5) { let k = noise(vec3f(p.z * 6.0, atan2(p.y, p.x) * 0.5, 1.0)); m.rough += (k - 0.5) * 0.14; m.alb *= 0.94 + 0.1 * k;
  } else if (id == 6) { let t = wood(p, vec3f(2.0, 5.0, 1.0)); m.alb *= t.x * 1.08; m.rough += t.y;
  } else if (id == 7) { let q = abs(uv); let e = fuv.x + 1.0; let st = smoothstep(-e, e, sin(length(uv * vec2f(1.0, 1.35)) * 0.021) * 40.0); m.alb = mix(m.alb, m.alb * vec3f(0.42, 0.5, 0.62), st * 0.8) * (0.9 + 0.2 * noise(p * 0.4)); m.rough = 0.95;
  } else if (id == 8) { let v = abs(fbm(p * 0.006 + 4.0 * fbm(p * 0.003)) - 0.47); m.alb *= mix(0.62, 1.0, smoothstep(0.0, 0.07, v)); m.rough += 0.1 * noise(p * 0.05);
  } else if (id == 9) { let t = 0.8 + 0.45 * fbm(p * 0.5) + 0.3 * (noise(p * 2.7) - 0.5) * exp(-fw * 2.0); m.alb *= t; m.rough = 0.95; m.bump = noise3(p * 1.4) * 0.35 * exp(-fw); // wool felt
  } else if (id == 10) { m.alb *= 0.8 + 0.4 * noise(p * vec3f(0.02, 0.2, 0.02)); }
  let q = parts[s.i].tint; m.alb = mix(m.alb, q.rgb, q.a); m.rough = clamp(m.rough, 0.06, 1.0);
  return m;
}

fn shadow(P: vec3f, N: vec3f, frag: vec2f) -> f32 {
  let nl = dot(N, F.sun); if (nl <= 0.0) { return 0.0; }
  let c = F.light * vec4f(P + N * (0.5 + 1.2 * (1.0 - nl)) * F.lightR / 260.0, 1.0); let uv = c.xy * vec2f(0.5, -0.5) + 0.5; let z = c.z - 0.0008;
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { return 1.0; }
  let dim = f32(textureDimensions(smap).x); let phi = ign(frag) * 6.2831853; let search = F.soft * 0.11; var zb = 0.0; var nb = 0.0;
  for (var i = 0; i < 9; i++) { let r = sqrt((f32(i) + 0.5) / 9.0) * max(search, 1.5 / dim); let a = phi + f32(i) * 2.399963; let d = textureLoad(smap, vec2i(clamp(uv + vec2f(cos(a), sin(a)) * r, vec2f(0.0), vec2f(0.9999)) * dim), 0); if (d < z) { zb += d; nb += 1.0; } }
  if (nb < 0.5) { return 1.0; }
  let w = clamp((z - zb / nb) * F.soft, 1.2 / dim, 0.09); var s = 0.0;
  for (var i = 0; i < 16; i++) { let r = sqrt((f32(i) + 0.5) / 16.0) * w; let a = phi + f32(i) * 2.399963; s += textureSampleCompareLevel(smap, cmp, uv + vec2f(cos(a), sin(a)) * r, z); }
  return s / 16.0;
}
fn spec(N: vec3f, V: vec3f, L: vec3f, a: f32, f0: vec3f) -> vec3f {
  let H = normalize(V + L); let nh = saturate(dot(N, H)); let nl = saturate(dot(N, L)); let nv = abs(dot(N, V)) + 1e-4; let a2 = a * a;
  let d = nh * nh * (a2 - 1.0) + 1.0; let D = a2 / (3.14159 * d * d); let vis = 0.5 / (nl * sqrt(nv * nv * (1.0 - a2) + a2) + nv * sqrt(nl * nl * (1.0 - a2) + a2) + 1e-5);
  return (f0 + (1.0 - f0) * pow(1.0 - saturate(dot(V, H)), 5.0)) * D * vis * nl;
}
/** What a reflected ray sees: the real walls of the box and its light panels, blurred by roughness and distance. */
fn surroundings(P: vec3f, R: vec3f, rough: f32) -> vec3f {
  let t3 = max((F.lo - P) / (R + vec3f(1e-6)), (F.hi - P) / (R + vec3f(1e-6))); let t = max(0.0, min(t3.x, min(t3.y, t3.z))); let H = P + R * t;
  var f = 0; var n = vec3f(0.0);
  if (t3.x <= t3.y && t3.x <= t3.z) { f = select(0, 1, R.x > 0.0); n = vec3f(-sign(R.x), 0.0, 0.0); } else if (t3.y <= t3.z) { f = select(2, 3, R.y > 0.0); n = vec3f(0.0, -sign(R.y), 0.0); } else { f = select(4, 5, R.z > 0.0); n = vec3f(0.0, 0.0, -sign(R.z)); }
  // Light also spreads over the reflected lobe, so rough surfaces look at the average field.
  let wallE = irradiance(mix(H, P, rough * 0.4), n * (1.0 - 0.6 * rough)); var c = F.wall[f].rgb * wallE / 3.14159 * 1.0;
  if (F.wall[f].a < 0.5) { c = F.wall[f].rgb * (0.7 + 0.5 * R.y); }
  for (var i = 0; i < i32(F.panels); i++) {
    let q = F.panel[i]; let pn = normalize(cross(q.u, q.v)); let dn = dot(R, pn); if (dn >= -0.001) { continue; }
    let d = dot(q.c - P, pn) / dn; if (d <= 0.0) { continue; }
    let h = P + R * d - q.c; let uu = dot(q.u, q.u); let vv = dot(q.v, q.v); let s = vec2f(dot(h, q.u) / uu, dot(h, q.v) / vv); let k = (0.04 + rough * rough * 1.7) * d / vec2f(sqrt(uu), sqrt(vv));
    let e = smoothstep(-k - 1.0, k - 1.0, s) * (1.0 - smoothstep(1.0 - k, 1.0 + k, s)); c += q.color * e.x * e.y / (1.0 + 0.6 * k.x * k.y) * smoothstep(0.0, 0.25, -dn);
  }
  return c;
}
fn aoAt(frag: vec2f, z: f32) -> f32 {
  let d = vec2f(textureDimensions(aot)); let p = frag / F.px * d - 0.5; let b = floor(p); let f = p - b; var s = 0.0; var w = 0.0;
  for (var i = 0; i < 4; i++) { let o = vec2f(f32(i & 1), f32(i >> 1)); let q = vec2i(clamp(b + o, vec2f(0.0), d - 1.0)); let k = (abs(1.0 - o.x - f.x) * abs(1.0 - o.y - f.y) + 0.002) * exp(-abs(textureLoad(zt, q, 0).x - z) * 0.6) + 1e-5; s += textureLoad(aot, q, 0).x * k; w += k; }
  return s / w;
}
struct Out { @location(0) c: vec4f, @builtin(sample_mask) mask: u32 }
@fragment fn fs(s: S, @builtin(front_facing) front: bool) -> Out {
  let st = parts[s.i].state; if (cut(s.w, s.i)) { discard; }
  var mask = 0xFu;
  if (st.y < 0.995) { let k = i32(floor(st.y * 4.0 + ign(s.pos.xy + 3.0 * f32(s.i)))); if (k <= 0) { discard; } mask = (1u << u32(min(k, 4))) - 1u; mask = ((mask << (s.i % 4u)) | (mask >> (4u - s.i % 4u))) & 0xFu; }
  let V = normalize(F.eye - s.w); var P = s.w; var N = normalize(s.n); let ng = N; var m = material(s, N);
  let capped = !front && st.z > 0.5;
  if (capped) { // the cut face of a solid part
    N = F.clip.xyz; P = F.eye - V * (dot(F.eye, N) - F.clip.w) / dot(V, N); let q = P; let t = q.x + q.y + q.z; let hatch = smoothstep(0.35, 0.5, abs(fract(t / 2.4) - 0.5) * 2.0);
    m.alb = mix(m.alb, vec3f(dot(m.alb, vec3f(0.33))), 0.2) * mix(0.55, 1.0, hatch); m.metal *= 0.25; m.rough = 0.55; m.bump = vec3f(0.0);
  } else if (!front) { N = -N; }
  N = normalize(N + (parts[s.i].m * vec4f(m.bump, 0.0)).xyz / length(parts[s.i].m[0].xyz));
  // Specular anti-aliasing: curvature inside a pixel widens the highlight.
  let dn = fwidth(ng); let rough = sqrt(saturate(m.rough * m.rough + min(0.2, 0.35 * dot(dn, dn)))); let a = rough * rough;
  let ao = select(aoAt(s.pos.xy, s.w.z), 0.95, capped); let f0 = mix(vec3f(0.04), m.alb, m.metal); let dif = m.alb * (1.0 - m.metal); let nv = saturate(dot(N, V));
  let sh = select(shadow(P, N, s.pos.xy), 1.0, capped); let nl = saturate(dot(N, F.sun));
  var c = F.sunColor * sh * (dif / 3.14159 * nl + spec(N, V, F.sun, max(a, F.soft * 0.18), f0));
  for (var i = 0; i < i32(F.lamps); i++) { let q = F.lamp[i]; let w = q.pos - P; let d2 = max(dot(w, w), q.size * q.size); let L = normalize(w); c += q.color / d2 * mix(ao, 1.0, 0.4) * (dif / 3.14159 * saturate(dot(N, L)) + spec(N, V, L, max(a, 0.05), f0)); }
  let bounce = ao * mix(vec3f(1.0), 1.0 + 0.5 * dif, 1.0 - ao); let E = irradiance(P + N * 3.0, N); c += dif / 3.14159 * E * bounce;
  let R = reflect(-V, N); let k = rough * vec4f(-1.0, -0.0275, -0.572, 0.022) + vec4f(1.0, 0.0425, 1.04, -0.04); let aa = min(k.x * k.x, exp2(-9.28 * nv)) * k.x + k.y; let ab = vec2f(-1.04, 1.04) * aa + k.zw;
  var env = E * 0.28; if (rough < 0.78) { env = surroundings(P, R, rough); }
  c += (f0 * ab.x + ab.y) * env * saturate(pow(nv + ao, exp2(-14.0 * a)) - 1.0 + ao);
  c += m.alb * s.surf.z * 14.0 * (1.0 + st.w) + m.alb * st.w * s.surf.w * 14.0;
  let rim = pow(1.0 - nv, 2.2); c = mix(c, F.accent * (0.35 + 2.2 * rim) * 0.9, st.x * (0.14 + 0.7 * rim));
  return Out(vec4f(max(c, vec3f(0.0)), 1.0), mask);
}`;

export const DOWN = FULL + /* wgsl */`
@group(0) @binding(0) var t: texture_2d<f32>; @group(0) @binding(1) var s: sampler;
@fragment fn first(q: Q) -> @location(0) vec4f { let c = box4(q.uv); let l = max(c.r, max(c.g, c.b)); return vec4f(c * min(1.0, 12.0 / (l + 1e-4)) * smoothstep(1.4, 4.0, l), 1.0); }
fn box4(uv: vec2f) -> vec3f { let o = 1.0 / vec2f(textureDimensions(t)); return (textureSampleLevel(t, s, uv + o, 0.0) + textureSampleLevel(t, s, uv - o, 0.0) + textureSampleLevel(t, s, uv + o * vec2f(1.0, -1.0), 0.0) + textureSampleLevel(t, s, uv + o * vec2f(-1.0, 1.0), 0.0)).rgb * 0.25; }
@fragment fn down(q: Q) -> @location(0) vec4f { return vec4f(box4(q.uv), 1.0); }
@fragment fn up(q: Q) -> @location(0) vec4f { return vec4f(box4(q.uv) * 0.75, 1.0); }
`;
export const FINISH = COMMON + FULL + /* wgsl */`
@group(1) @binding(0) var t: texture_2d<f32>; @group(1) @binding(1) var bl: texture_2d<f32>; @group(1) @binding(2) var s: sampler;
@fragment fn fs(q: Q) -> @location(0) vec4f {
  var c = (textureSampleLevel(t, s, q.uv, 0.0).rgb + textureSampleLevel(bl, s, q.uv, 0.0).rgb * 0.05) * F.exposure;
  // Khronos PBR Neutral tone mapping, which keeps material colours true.
  let x = min(c.r, min(c.g, c.b)); let o = select(0.04, x - 6.25 * x * x, x < 0.08); c -= o; let p = max(c.r, max(c.g, c.b)); let st = 0.76;
  if (p > st) { let d = 1.0 - st; let np = 1.0 - d * d / (p + d - st); c *= np / p; let g = 1.0 - 1.0 / (0.15 * (p - np) + 1.0); c = mix(c, vec3f(np), g); }
  c = select(1.055 * pow(max(c, vec3f(0.0)), vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308));
  return vec4f(c + (ign(q.pos.xy) - 0.5) / 255.0, 1.0);
}`;
