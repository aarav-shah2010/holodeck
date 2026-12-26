import { cameraAt, restore, windowOnDisplay } from '../core/calibration.ts';
import { throughGlass } from '../core/projection.ts';
import type { GestureEvent } from '../core/gestures.ts';
import { add, scale, sub, type Vec3 } from '../geometry/math.ts';
import { ACCEPT, loadAssembly } from '../io/index.ts';
import { Renderer } from '../render/renderer.ts';
import type { AssemblyWorld } from '../scene/assembly.ts';
import { gearbox } from '../scene/gearbox.ts';
import { imported, improve, whole, type Planned } from '../scene/imported.ts';
import { ease, ease3 } from '../scene/kit.ts';
import { RoomWorld } from '../scene/room.ts';
import { TargetsWorld } from '../scene/targets.ts';
import { TunnelWorld } from '../scene/tunnel.ts';
import type { Hold, World } from '../scene/types.ts';
import type { Assembly } from '../geometry/types.ts';
import { Director, type Reply } from '../ask/director.ts';
import { calibrate } from './calibrate.ts';
import { Listen, speak } from './listen.ts';
import { centreOf, pick } from './pick.ts';
import { Stage } from './stage.ts';
import { Watch } from './watch.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T, esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const view = $<HTMLCanvasElement>('view'), glass = $('glass'), query = new URLSearchParams(location.search), calm = matchMedia('(prefers-reduced-motion: reduce)'), now = () => performance.now() / 1000;
function halt(title: string, text: string, again = true): never { $('stop').innerHTML = `<h1>${esc(title)}</h1><p>${esc(text)}</p>${again ? '<button class="main" onclick="location.reload()">Reload</button>' : ''}`; $('stop').hidden = false; throw new Error(title); }

const cal = restore(localStorage.getItem('holodeck.calibration'), devicePixelRatio), save = () => localStorage.setItem('holodeck.calibration', JSON.stringify(cal));
if (!navigator.gpu) halt('This browser cannot draw the scene', 'Holodeck needs WebGPU. Use a current version of Chrome or Edge, or Safari 26 or later.', false);
const r = await Renderer.create(view).catch((e) => halt('The graphics processor is not available', (e as Error).message));
r.device.lost.then((i) => { if (i.reason !== 'destroyed') halt('The graphics processor was reset', 'This can happen after sleep or when the graphics memory runs out. Reload to carry on.'); });
r.device.addEventListener('uncapturederror', (e) => console.error((e as GPUUncapturedErrorEvent).error.message));

// Scenes
const SCENES: [string, string][] = [['gearbox', 'Robot joint'], ['tunnel', 'Wind tunnel'], ['room', 'Living room'], ['targets', 'Targets']];
const made = new Map<string, World>(); let mine: Assembly | null = null;
const make = async (id: string): Promise<World> => {
  let w = made.get(id); if (w) return w;
  w = id === 'tunnel' ? new TunnelWorld() : id === 'room' ? new RoomWorld() : id === 'targets' ? new TargetsWorld() : gearbox(await fetch('assets/gearbox.json').then((x) => { if (!x.ok) throw new Error('The gearbox data is missing. Run: npm run bake'); return x.json(); }));
  made.set(id, w); return w;
};
const wanted = SCENES.some(([k]) => k === query.get('scene')) ? query.get('scene')! : 'gearbox';
const stage = new Stage(r, await make(wanted).catch((e) => halt('This scene did not load', (e as Error).message)));
r.scale = Math.min(2, devicePixelRatio);

const director = new Director({
  get world() { return stage.world; }, get model() { return !!mine; },
  async go(id) { try { const w = await make(id); show(w); return null; } catch (e) { return (e as Error).message; } },
  async think(body) { const x = await fetch('/api/interpret', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return x.json(); },
  adopt() { if (!mine) return 'Open a 3D file first, then ask for your model.'; const m = whole(mine); (stage.world as TunnelWorld).adopt(mine.name, m, mine.parts[0].material); return null; },
});
function show(w: World) { drop(true); stage.show(w); director.opened(w); history.replaceState(null, '', w.id === 'model' ? location.pathname : `?scene=${w.id}`); paint(); }
director.opened(stage.world);

// Where the viewer's eyes are: camera when it can see them, tour, or the pointer.
const watch = new Watch(() => cal); let point = { x: 0.5, y: 0.42 }, keys: Vec3 = [0, 0, 0], reach = 600, trust = 0, seen: Vec3 = [0, 30, 600], idle: Vec3 = [0, 30, 600], guide: Vec3 | null = null, t0 = now(), frozen = false;
// Browsers report window positions across all displays. Subtract the corner of the one we are on, ignoring a menu bar or dock.
const corner = (v: number | undefined, size: number) => (v !== undefined && Math.abs(v) > size * 0.4 ? v : 0);
const chrome = () => ({ x: window.screenX - corner((screen as any).availLeft, screen.width) + (outerWidth - innerWidth) / 2, y: window.screenY - corner((screen as any).availTop, screen.height) + Math.max(0, outerHeight - innerHeight) });
let spot = { cx: 0, cy: 0 };
function eyeNow(dt: number, t: number): Vec3 {
  const S = stage.size, base: Vec3 = guide ?? [(point.x - 0.5) * S.w * 1.15 + keys[0], (0.5 - point.y) * S.h * 0.95 + 20 + keys[1], reach]; let to = base;
  if (!calm.matches && t - t0 < 3.2 && !guide) { const u = (t - t0) / 3.2; to = add(base, [-190 * Math.sin(u * Math.PI * 2) * (1 - u), 34 * Math.sin(u * Math.PI), 0]); } // one sway on arrival, to show the depth
  if (!frozen) idle = ease3(idle, to, guide ? 0.7 : 0.13, dt);
  const e = watch.eye(t + 0.02); if (e) seen = [e[0] - spot.cx, e[1] - spot.cy, e[2]];
  trust = ease(trust, e ? 1 : 0, e ? 0.18 : 0.6, dt); if (trust < 0.002) return idle; if (trust > 0.998) return seen;
  return add(scale(seen, trust), scale(idle, 1 - trust));
}

// Holding things, by pointer or by hand. Both reach along the line of sight, so what you cover is what you take.
interface Grab { id: number; hold: Hold; at: Vec3; from: Vec3; pull: number; turn: number; gain: number }
const grabs = new Map<string, Grab>(); let hover = -1, orbit: { x: number; y: number; ox: number; oy: number } | null = null;
const local = (p: Vec3): Vec3 => [p[0] - spot.cx, p[1] - spot.cy, p[2]];
/** A pinch that just misses takes the closest thing within about a fingertip's width on the glass. */
function near(through: Vec3) { const [x, y] = throughGlass(stage.eye, through); for (const r of [6, 12]) for (let k = 0; k < 8; k++) { const h = pick(stage.world, stage.eye, [x + r * Math.cos(k * Math.PI / 4), y + r * Math.sin(k * Math.PI / 4), 0]); if (h) return h; } return null; }
function take(who: string, through: Vec3, at?: Vec3): boolean {
  const w = stage.world, hit = pick(w, stage.eye, through) ?? (at ? near(through) : null); if (!hit || !w.hold) return false;
  director.mark(); undoState(); const hold = w.hold(hit.id, hit.at); if (!hold) return false; director.tour = null; guide = null;
  const d = (p: Vec3) => Math.hypot(...sub(p, stage.eye)); grabs.set(who, { id: hit.id, hold, at: hit.at, from: at ?? through, pull: 0, turn: 0, gain: at ? Math.min(4, d(hit.at) / Math.max(120, d(at))) : 1 }); return true;
}
function drop(all?: boolean, who?: string) { for (const [k, g] of grabs) if (all || k === who) { g.hold.end(); grabs.delete(k); } frozen = grabs.has('mouse'); }
const along = (x: number, y: number, z: number): Vec3 => { const e = stage.eye, g = stage.fromGlass(x, y), k = (e[2] - z) / e[2]; return [e[0] + (g[0] - e[0]) * k, e[1] + (g[1] - e[1]) * k, z]; };
const at = (e: PointerEvent | MouseEvent) => { const b = view.getBoundingClientRect(); return { x: (e.clientX - b.left) / b.width, y: (e.clientY - b.top) / b.height }; };
view.addEventListener('pointerdown', (e) => {
  const p = at(e); view.setPointerCapture(e.pointerId); if (e.button === 0 && !e.altKey && take('mouse', stage.fromGlass(p.x, p.y))) { frozen = true; view.classList.add('held'); return; }
  orbit = { ...p, ox: p.x, oy: p.y }; frozen = true; director.mark(); undoState();
});
view.addEventListener('pointermove', (e) => {
  const p = at(e), g = grabs.get('mouse');
  if (g) { if (e.shiftKey) g.turn -= (e.movementX || 0) * 0.012; else { const z = g.at[2] + g.pull; g.hold.move(along(p.x, p.y, z), g.turn); } if (e.shiftKey) g.hold.move(along(p.x, p.y, g.at[2] + g.pull), g.turn); point = p; return; }
  if (orbit) { const w = stage.world; if (Math.hypot(p.x - orbit.ox, p.y - orbit.oy) > 0.004) { if (w.id !== 'room') { w.turn('y', (p.x - orbit.x) * 220); if (w.id !== 'tunnel') w.turn('x', (p.y - orbit.y) * 160); } orbit = { ...orbit, ...p }; } return; }
  point = p;
});
const up = () => { drop(false, 'mouse'); orbit = null; frozen = false; view.classList.remove('held'); };
view.addEventListener('pointerup', up); view.addEventListener('pointercancel', up); view.addEventListener('contextmenu', (e) => e.preventDefault());
view.addEventListener('wheel', (e) => { e.preventDefault(); const g = grabs.get('mouse'); if (g) { g.pull = Math.max(-300, Math.min(300, g.pull + e.deltaY * 0.4)); const p = point; g.hold.move(along(p.x, p.y, g.at[2] + g.pull), g.turn); } else reach = Math.min(1400, Math.max(260, reach * Math.exp(e.deltaY * 0.001))); }, { passive: false });
view.addEventListener('dblclick', (e) => { const p = at(e), w = stage.world; if (w.inspected !== null) { w.inspect(null); return; } const h = pick(w, stage.eye, stage.fromGlass(p.x, p.y)); if (h && w.id !== 'room') { director.mark(); w.inspect(h.id); say({ text: w.items.find((i) => i.id === h.id)!.about || w.items.find((i) => i.id === h.id)!.name, from: 'built in', ok: true }); undoState(); } });
watch.onGesture = (e: GestureEvent) => {
  const w = stage.world;
  if (e.type === 'grab') take(e.side, local(e.at), local(e.at)); else if (e.type === 'release') drop(false, e.side);
  else if (e.type === 'drag') { const g = grabs.get(e.side); if (g) { const d = scale(sub(local(e.at), g.from), g.gain); g.hold.move(add(g.at, d), e.twist); } }
  else { if (e.phase === 'start') { director.mark(); undoState(); } w.spread?.(e.phase, e.ratio, e.twist); }
};

// Asking
const line = $<HTMLInputElement>('line'), reply = $('reply'), listen = new Listen(); let waiting = 0;
function say(x: Pick<Reply, 'text' | 'from' | 'ok' | 'did'>, aloud = false) { reply.className = x.ok ? '' : 'no'; reply.innerHTML = `<span>${esc(x.text)}${x.from === 'AI' ? ` <i>Written by AI.${x.did ? ` What changed: ${esc(x.did)}` : ' Nothing was changed.'}</i>` : ''}</span>`; if (aloud && x.text) speak(x.text); }
async function ask(text: string, aloud = false) {
  if (!text.trim()) return; const n = ++waiting, slow = setTimeout(() => { if (n === waiting) say({ text: 'Thinking…', from: 'built in', ok: true }); }, 250); director.tour = null; guide = null;
  try { const x = await director.ask(text); if (n === waiting) { say(x, aloud); lead(x); } return x; } catch (e) { if (n === waiting) say({ text: (e as Error).message, from: 'built in', ok: false }); } finally { clearTimeout(slow); undoState(); paint(false); }
}
/** Starts a tour at its first stop straight away, since the reply already speaks that line. */
function lead(x: Reply) { if (x.ops?.[0]?.op === 'tour') spoken = true; }
let spoken = false;
$('ask').addEventListener('submit', (e) => { e.preventDefault(); const t = line.value; line.value = ''; void ask(t); });
const mic = $('mic'), micText = () => { mic.textContent = { off: 'Hold to talk', opening: 'Opening…', on: 'Listening', thinking: 'Writing it down…' }[listen.state]; mic.classList.toggle('on', listen.state === 'on'); };
listen.onState = micText;
const talk = async () => { speechSynthesis.cancel(); try { await listen.start(); } catch (e) { say({ text: (e as Error).message, from: 'built in', ok: false }); } };
const hush = async () => { try { const t = await listen.stop(); if (t) { line.value = t; await ask(t, true); line.value = ''; } else if (listen.state === 'off') say({ text: 'I heard nothing. Hold the button while you speak.', from: 'built in', ok: false }); } catch (e) { say({ text: (e as Error).message, from: 'built in', ok: false }); } };
mic.addEventListener('pointerdown', (e) => { mic.setPointerCapture(e.pointerId); void talk(); }); mic.addEventListener('pointerup', () => void hush()); mic.addEventListener('pointercancel', () => void hush());
mic.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); void talk(); } }); mic.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') void hush(); });

// Opening a model
let planner: Worker | null = null;
async function open(files: File[]) {
  if (!files.length) return; const big = files.reduce((s, f) => s + f.size, 0); if (big > 200e6) { say({ text: 'That is more than 200 MB. Export a lighter version.', from: 'built in', ok: false }); return; }
  say({ text: `Opening ${files[0].name}…`, from: 'built in', ok: true });
  try {
    const asm = await loadAssembly(await Promise.all(files.map(async (f) => ({ name: f.name, data: await f.arrayBuffer() })))), tris = asm.parts.reduce((s, p) => s + p.mesh.indices.length / 3, 0);
    if (tris > 3e6) throw new Error(`This model has ${(tris / 1e6).toFixed(1)} million triangles. Holodeck stays smooth up to about 1 million. Export a lighter version.`); if (asm.parts.length > 900) throw new Error('This model has more than 900 parts. Open a sub-assembly instead.');
    mine = asm; const w = imported(asm, files[0].name); made.set('model', w); show(w); planner?.terminate();
    const n = asm.parts.length; say({ text: n === 1 ? 'Opened. It is a single piece, so there is nothing to take apart.' : `Opened, ${n} parts. ${n <= 160 ? 'Working out how it comes apart.' : 'It has too many parts to plan, so they spread from the centre.'}`, from: 'computed', ok: true });
    if (n > 1 && n <= 160) {
      const k = planner = new Worker(new URL('./plan.worker.ts', import.meta.url), { type: 'module' }), end = setTimeout(() => { k.terminate(); done(null); }, 60000);
      const done = (p: Planned | null) => { clearTimeout(end); k.terminate(); if (made.get('model') !== w) return; const ok = p && improve(w as AssemblyWorld, p); if (stage.world === w) say({ text: ok ? `It comes apart in ${p.plan.steps.length} steps, each checked for collisions. Try "take it apart".` : 'No collision-free way to take it apart was found, so its parts spread from the centre instead.', from: 'computed', ok: true }); };
      k.onmessage = (e) => done(e.data.error ? null : e.data); k.onerror = () => done(null); k.postMessage(asm);
    }
  } catch (e) { say({ text: (e as Error).message, from: 'built in', ok: false }); }
}
const file = $<HTMLInputElement>('file'); file.onchange = () => { void open([...file.files ?? []]); file.value = ''; };
addEventListener('dragover', (e) => { e.preventDefault(); $('drop').hidden = false; }); addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('drop').hidden = true; });
addEventListener('drop', (e) => { e.preventDefault(); $('drop').hidden = true; const f = [...e.dataTransfer?.files ?? []].filter((x) => ACCEPT.some((a) => x.name.toLowerCase().endsWith(a)) || e.dataTransfer!.files.length === 1); void open(f); });

// Buttons
const undoState = () => { $<HTMLButtonElement>('undo').disabled = !director.canUndo; };
$('undo').onclick = () => void ask('undo'); $('open').onclick = () => file.click(); $('tour').onclick = () => { if (director.tour) { director.tour = null; guide = null; paint(false); } else void ask('give me a tour'); };
$('cam').onclick = () => { if (['off', 'failed'].includes(watch.state)) void watch.start(); else watch.stop(); }; $('fit').onclick = () => calibrate($<HTMLDialogElement>('calibrate'), cal, watch, () => add(stage.eye, [spot.cx, spot.cy, 0]), save);
$('full').onclick = () => { if (document.fullscreenElement) void document.exitFullscreen(); else void document.documentElement.requestFullscreen().catch(() => say({ text: 'This browser did not allow full screen here.', from: 'built in', ok: false })); };
document.addEventListener('fullscreenchange', () => { $('full').textContent = document.fullscreenElement ? 'Leave full screen' : 'Full screen'; });
let first = true;
watch.onState = () => {
  const on = ['live', 'lost', 'starting'].includes(watch.state) && !watch.simulated, c = $('cam'); c.textContent = watch.state === 'starting' ? 'Starting camera…' : on ? 'Camera on' : 'Look with camera'; c.setAttribute('aria-pressed', String(on)); c.classList.toggle('lost', watch.state === 'lost');
  if (watch.state === 'failed') say({ text: watch.why, from: 'built in', ok: false });
  if (watch.state === 'live' && !watch.simulated && first) { first = false; say({ text: cal.measured.distance ? 'I can see you. Move your head to look around, and pinch to take hold.' : 'I can see you. Move your head to look around, and pinch to take hold. Calibrate for the steadiest picture.', from: 'built in', ok: true }); }
};
addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || (document.querySelector('dialog[open]'))) return; const k = e.key;
  if (k.startsWith('Arrow')) { e.preventDefault(); const i = /Left|Right/.test(k) ? 0 : 1; keys[i] = Math.max(-300, Math.min(300, keys[i] + (/Right|Up/.test(k) ? 25 : -25))); }
  else if (k === '/') { e.preventDefault(); line.focus(); } else if (k === 'i') $('gauge').hidden = !$('gauge').hidden; else if (k === 'h') document.body.classList.toggle('bare'); else if (k === 'Escape') { if (stage.world.inspected !== null) stage.world.inspect(null); director.tour = null; guide = null; document.body.classList.remove('bare'); paint(false); } else if (k === 'z' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void ask('undo'); } else if (k === '0') { keys = [0, 0, 0]; reach = 600; }
});

// Lettering and dials
const dials = new Map<string, { i: HTMLInputElement; o: HTMLOutputElement }>();
function paint(fresh = true) {
  const w = stage.world; $('scenes').innerHTML = [...SCENES, ...(mine ? [['model', made.get('model')!.title]] : [])].map(([k, n]) => `<button type="button" data-k="${k}"${k === w.id ? ' aria-current="page"' : ''}>${esc(n)}</button>`).join('');
  $('tour').textContent = director.tour ? 'Stop the tour' : 'Show me around'; undoState(); if (!fresh) return;
  if (!waiting || !reply.textContent) say({ text: w.hint, from: 'built in', ok: true }); $('tries').innerHTML = w.examples.map((e) => `<button type="button">${esc(e)}</button>`).join(''); dials.clear(); const box = $('dials'); box.replaceChildren();
  for (const p of w.params) {
    const l = document.createElement('label'), s = document.createElement('span'), o = document.createElement('output'), i = document.createElement('input'); s.textContent = p.label; Object.assign(i, { type: 'range', min: String(p.min), max: String(p.max), step: String(p.step) }); i.value = String(p.value); i.setAttribute('aria-label', p.label);
    let grabbed = false; i.oninput = () => { if (!grabbed) { grabbed = true; director.mark(); undoState(); } w.set(p.key, Number(i.value)); i.dataset.hot = '1'; }; i.onchange = () => { grabbed = false; delete i.dataset.hot; }; l.append(s, o, i); box.append(l); dials.set(p.key, { i, o });
  }
  if (w.id === 'gearbox' || w.id === 'tunnel') { const b = document.createElement('button'); b.type = 'button'; b.id = 'run'; b.onclick = () => { w.running = !w.running; }; box.append(b); }
}
$('scenes').onclick = (e) => { const k = (e.target as HTMLElement).dataset.k; if (k && k !== stage.world.id) { director.tour = null; guide = null; void director.run([{ op: 'go', world: k }]).then((x) => { say(x.error ? { text: x.error, from: 'built in', ok: false } : { text: stage.world.hint, from: 'built in', ok: true }); undoState(); }); } };
$('tries').onclick = (e) => { const b = (e.target as HTMLElement).closest('button'); if (b) void ask(b.textContent!); };

let factText = '';
function lettering() {
  const w = stage.world; for (const p of w.params) { const d = dials.get(p.key); if (!d) continue; const t = p.show(p.value); if (d.o.textContent !== t) d.o.textContent = t; if (!d.i.dataset.hot) d.i.value = String(p.value); d.i.style.setProperty('--at', `${(p.value - p.min) / (p.max - p.min) * 100}%`); d.i.setAttribute('aria-valuetext', t); }
  const run = document.getElementById('run'); if (run && run.textContent !== (w.running ? 'Stop' : 'Run')) run.textContent = w.running ? 'Stop' : 'Run';
  const f = w.facts().map((x) => `<dt>${esc(x.label)}</dt><dd${x.value.length > 16 ? ' class="long"' : ''}>${esc(x.value)}${x.from === 'simulated' ? ' <small>simulated</small>' : ''}</dd>`).join(''); if (f !== factText) { factText = f; $('facts').innerHTML = f; }
}
/** Labels stand in two columns on the glass, tied to their parts by lines. */
function notes() {
  const W = view.clientWidth, H = view.clientHeight, box = $('labels'), group = new Map<string, { title: string; text?: string; ai: boolean; at: { x: number; y: number }[] }>();
  for (const n of director.notes) { const i = stage.world.items.find((x) => x.id === n.part); if (!i || i.hidden) continue; const g = stage.onGlass(centreOf(i)); if (!g.front) continue; const k = n.title.replace(/ \d+$/, ''), s = group.get(k) ?? { title: k, text: n.text, ai: n.from === 'AI', at: [] }; s.at.push({ x: g.x * W, y: g.y * H }); s.text ??= n.text; group.set(k, s); }
  const list = [...group.values()].slice(0, 14); while (box.children.length > list.length) box.lastChild!.remove(); while (box.children.length < list.length) box.append(document.createElement('div'));
  const mid = list.length ? list.reduce((s, n) => s + n.at[0].x, 0) / list.length : 0, m = list.map((n, k) => { const el = box.children[k] as HTMLElement, html = `<b>${esc(n.title)}${n.at.length > 1 ? `, ${n.at.length}` : ''}</b>${n.text ? `<span>${esc(n.text)}${n.ai ? ' <i>Written by AI</i>' : ''}</span>` : ''}`; if (el.dataset.h !== html) { el.innerHTML = html; el.dataset.h = html; } const x = n.at.reduce((s, a) => s + a.x, 0) / n.at.length, y = n.at.reduce((s, a) => s + a.y, 0) / n.at.length; return { n, el, x, y, h: el.offsetHeight, w: el.offsetWidth, left: list.length === 1 ? x > W * 0.5 : x < mid }; });
  let lines = '';
  for (const left of [true, false]) {
    const c = m.filter((q) => q.left === left).sort((a, b) => a.y - b.y), top = left ? 104 : $('facts').offsetTop + $('facts').offsetHeight + 12, need = c.reduce((s, q) => s + q.h + 10, 0); let y = Math.max(top, Math.min(H - need - 14, (c[0]?.y ?? 0) - (c[0]?.h ?? 0) / 2));
    for (const [k, q] of c.entries()) { const rest = c.slice(k).reduce((s, z) => s + z.h + 10, 0); y = Math.max(y, Math.min(q.y - q.h / 2, H - rest - 14)); const x = left ? 26 : W - q.w - 26; q.el.style.transform = `translate(${x}px, ${y}px)`; const ex = left ? x + q.w : x, ey = y + 18; for (const a of q.n.at) lines += `<path d="M${ex} ${ey}L${a.x.toFixed(1)} ${a.y.toFixed(1)}"/><circle cx="${a.x.toFixed(1)}" cy="${a.y.toFixed(1)}" r="3.5"/>`; y += q.h + 10; }
  }
  const L = document.getElementById('leaders')!; if (L.innerHTML !== lines) L.innerHTML = lines;
}
const rings = [$('ring0'), $('ring1')], tag = $('name');
function pointers(t: number, dt: number) {
  const w = stage.world, g = watch.grips(t), W = view.clientWidth, H = view.clientHeight; let over = -1, tx = 0, ty = 0;
  rings.forEach((el, k) => { const h = g[k]; if (!h) { el.style.opacity = '0'; return; } const [gx, gy] = throughGlass(stage.eye, local(h.at)), x = (gx / stage.size.w + 0.5) * W, y = (0.5 - gy / stage.size.h) * H; el.style.opacity = '1'; el.style.transform = `translate(${x}px, ${y}px)`; el.classList.toggle('shut', h.pinched); if (!h.pinched) { const q = pick(w, stage.eye, local(h.at)) ?? near(local(h.at)); if (q) { over = q.id; tx = x; ty = y; } } });
  if (!g.length && !orbit && !grabs.size && view.matches(':hover')) { const p = stage.fromGlass(point.x, point.y), q = pick(w, stage.eye, p); if (q) { over = q.id; tx = point.x * W; ty = point.y * H; } }
  hover = grabs.size ? [...grabs.values()][0].id : over; view.classList.toggle('over', over >= 0);
  for (const i of w.items) if (i.pick) i.highlight = ease(i.highlight ?? 0, i.id === hover ? (grabs.size ? 0.5 : 0.32) : 0, 0.07, dt);
  const it = over >= 0 && w.inspected === null ? w.items.find((i) => i.id === over) : null; tag.style.opacity = it ? '1' : '0'; if (it) { if (tag.textContent !== it.name) tag.textContent = it.name; tag.style.transform = `translate(${Math.min(W - 160, tx + 18)}px, ${Math.min(H - 34, ty + 18)}px)`; }
}

// The frame
let last = now(), frames = 0, slow = 0, shown = 0; const work: number[] = [];
function gauge() {
  const p = Object.entries(r.passMs).sort((a, b) => b[1] - a[1]).slice(0, 5), s = watch.stats, e = stage.eye;
  $('gauge').textContent = [`Picture    ${shown.toFixed(0)} frames a second, ${r.canvas.width} by ${r.canvas.height}`, `Graphics   ${r.gpuMs.toFixed(1)} ms (${p.map(([k, v]) => `${k} ${v.toFixed(1)}`).join(', ')})`, `Triangles  ${r.triangles.toLocaleString('en')}`, `Your eyes  ${(e[0] / 10).toFixed(1)}, ${(e[1] / 10).toFixed(1)}, ${(e[2] / 10).toFixed(1)} cm ${watch.state === 'live' ? (watch.simulated ? 'from the simulated viewer' : 'from the camera') : 'from the pointer'}`, watch.state === 'off' ? 'Camera     off' : `Tracking   ${s.fps.toFixed(0)} a second, ${s.latency.toFixed(0)} ms behind, ${s.jitter.toFixed(2)} mm of noise per reading`].join('\n');
}
function frame() { requestAnimationFrame(frame); if (!pumping && !document.hidden) tick(); }
let pumping = false;
function tick() {
  const t = now(), dt = Math.min(0.1, t - last); last = t;
  const b = view.getBoundingClientRect(), c = chrome(), q = windowOnDisplay(cal, { x: c.x + b.left, y: c.y + b.top, w: b.width, h: b.height }, { w: screen.width, h: screen.height }); spot = q; stage.resize({ w: q.w, h: q.h });
  stage.eye = eyeNow(dt, t); stage.frame(dt); pointers(t, dt); notes(); if (frames++ % 4 === 0) lettering();
  if (director.tour) void director.step(t).then((s) => { if (s) { guide = s.eye ?? null; if (!spoken) say({ text: s.say, from: 'built in', ok: true }, query.has('voice')); spoken = false; undoState(); } }); else if (guide) { guide = null; paint(false); if (query.has('demo')) next(); }
  work.push(dt); if (work.length > 40) work.shift(); if (frames % 20 === 0) {
    shown = work.length / work.reduce((s, x) => s + x, 0); if (!$('gauge').hidden) gauge();
    // Sharpness gives way before smoothness does.
    const full = Math.min(2, devicePixelRatio); if (r.gpuMs > 14.5) slow++; else if (r.gpuMs < 8 && r.scale < full) slow--; else slow = 0;
    if (slow > 3) { r.scale = Math.max(full * 0.5, r.scale * 0.88); slow = 0; } if (slow < -8) { r.scale = Math.min(full, r.scale * 1.12); slow = 0; }
  }
}
paint(); requestAnimationFrame(frame);
void fetch('/api/status').then((x) => x.json()).then((s) => { if (!s.sense) { $<HTMLButtonElement>('cam').disabled = true; $<HTMLButtonElement>('mic').disabled = true; $('cam').title = $('mic').title = 'Camera tracking and speech use macOS. The pointer and typing work everywhere.'; } }).catch(() => {});
/** The launch demonstration: every scene's tour in turn, through the same commands anyone can type. */
function next() { const order = SCENES.map(([k]) => k), k = order[(order.indexOf(stage.world.id) + 1) % order.length]; void director.run([{ op: 'go', world: k }]).then(() => ask('give me a tour')); }
if (query.has('demo')) setTimeout(() => void ask('give me a tour'), 1200);
if (query.has('sim')) { const { viewer, drawnCamera } = await import('./sim.ts'); if (query.get('sim') === 'drawn') void watch.start(drawnCamera().stream); else watch.simulate(viewer(() => [spot.cx, spot.cy, 0], query.get('sim')!)); }
/** Runs frames back to back for some seconds, as fast as the graphics allow. The browser benchmark and checks use it, since a hidden page gets no animation frames. */
async function pump(seconds: number, each?: (t: number) => void) {
  pumping = true; last = now(); const a = now(), ms: number[] = [], cpu: number[] = []; let n = 0;
  while (now() - a < seconds) { const b = performance.now(); each?.(now() - a); tick(); cpu.push(performance.now() - b); await r.device.queue.onSubmittedWorkDone(); ms.push(performance.now() - b); n++; await new Promise((k) => { const c = new MessageChannel(); c.port1.onmessage = k; c.port2.postMessage(0); }); }
  pumping = false; const q = (v: number[], p: number) => [...v].sort((x, y) => x - y)[Math.floor((v.length - 1) * p)]; return { frames: n, fps: n / (now() - a), ms: q(ms, 0.5), ms95: q(ms, 0.95), cpu: q(cpu, 0.5), px: [r.canvas.width, r.canvas.height] };
}
(window as any).holodeck = { pump, listen, hush, stage, watch, director, ask, open, renderer: r, cal, cameraAt };
