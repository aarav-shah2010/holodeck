import { CARD_MM, PAPER_MM, type Calibration } from '../core/calibration.ts';
import { median, solveDistance, solveTilt } from '../core/pose.ts';
import type { Vec3 } from '../geometry/math.ts';
import type { Watch } from './watch.ts';

const STEPS = ['Screen size', 'Distance', 'Eye level'];
/** Three measurements with things people have at hand: a bank card, a sheet of paper, and their own eyes. */
export function calibrate(d: HTMLDialogElement, cal: Calibration, watch: Watch, eye: () => Vec3, save: () => void) {
  let step = 0, paper: keyof typeof PAPER_MM = /^en-(US|CA)/.test(navigator.language) ? 'letter' : 'a4', said = '', bad = false, busy = false, raf = 0;
  const live = () => watch.state === 'live' && !watch.simulated, $ = <T extends Element = HTMLElement>(q: string) => d.querySelector<T>(q)!;
  const ok = () => [cal.measured.display, cal.measured.distance, cal.measured.tilt];
  const head = (h: string, p: string) => `<ol>${STEPS.map((s, i) => `<li${i === step ? ' aria-current="step"' : ''}${ok()[i] ? ' class="ok"' : ''}>${s}</li>`).join('')}</ol><h2 id="cal-title">${h}</h2><p>${p}</p>`;
  const foot = (main: string) => `<p class="say${bad ? ' bad' : ''}" role="status">${said}</p><div class="row">${step ? '<button type="button" class="plain" data-a="back">Back</button>' : ''}<button type="button" class="plain" data-a="close">Close</button>${main}</div>`;
  const cam = '<button type="button" class="main" data-a="cam">Start the camera</button>', next = (t: string) => `<button type="button" class="plain" data-a="next">${t}</button>`;
  const side = () => { // side view, drawn to scale from the live numbers
    const e = eye(), H = screen.height * cal.mmPerPx, k = 0.42, x = (z: number) => 70 + z * k, y = (v: number) => 92 - v * k; const top = y(H / 2), bot = y(-H / 2);
    return `<svg viewBox="0 0 460 184" role="img" aria-label="Side view of the screen and your eyes, ${Math.round(e[2] / 10)} centimetres apart"><path d="M${x(0)} ${top}V${bot}" stroke="#18262b" stroke-width="5" stroke-linecap="round"/><path d="M${x(e[2])} ${y(e[1])}L${x(0)} ${top}M${x(e[2])} ${y(e[1])}L${x(0)} ${bot}" stroke="#c2410c" stroke-width="1.5" fill="none"/><path d="M${x(e[2])} ${y(e[1])}L${x(-110)} ${y(e[1] + (H / 2 - e[1]) * (e[2] + 110) / e[2])}M${x(e[2])} ${y(e[1])}L${x(-110)} ${y(e[1] + (-H / 2 - e[1]) * (e[2] + 110) / e[2])}" stroke="#c2410c" stroke-width="1" stroke-dasharray="3 4" fill="none" opacity=".6"/><circle cx="${x(e[2])}" cy="${y(e[1])}" r="7" fill="#18262b"/><text x="${Math.min(388, x(e[2]) + 14)}" y="${y(e[1]) + 5}" font-size="14" fill="#18262b">${Math.round(e[2] / 10)} cm</text></svg>`;
  };
  const draw = () => {
    if (step === 0) d.innerHTML = head('Hold a bank card against the screen', 'Every bank card is the same size. Move the slider until the outline matches the edges of yours. Now a millimetre behind the glass is a millimetre on your desk.') + `<div class="card" style="width:${CARD_MM / cal.mmPerPx}px;height:${53.98 / cal.mmPerPx}px">Card edge to card edge</div><label>Outline size <input type="range" id="card" min="240" max="900" step="0.5" value="${CARD_MM / cal.mmPerPx}"></label>` + foot('<button type="button" class="main" data-a="card">It matches</button>');
    if (step === 1) d.innerHTML = head('Measure how far away you are', 'Hold the long edge of a sheet of paper level between the camera and the top of your nose. Look at the camera, then press Measure. The picture will then stay steady as you lean in and out.') + `<div class="row"><label>Paper <select id="paper"><option value="a4"${paper === 'a4' ? ' selected' : ''}>A4, 297 mm</option><option value="letter"${paper === 'letter' ? ' selected' : ''}>US Letter, 279 mm</option></select></label><label>Distance between your pupils <input type="number" id="ipd" min="50" max="76" step="0.5" value="${cal.ipd}"> mm</label></div><p style="margin-top:10px">Most adults are between 58 and 68 mm. It is on a glasses prescription, marked PD.</p><div id="side">${side()}</div>` + foot(live() ? `${next('Skip')}<button type="button" class="main" data-a="paper"${busy ? ' disabled' : ''}>Measure</button>` : `${next('Skip')}${cam}`);
    if (step === 2) d.innerHTML = head('Bring your eyes level with the camera', 'Set the screen the way you use it, then raise or lower yourself until your eyes are at the height of the camera and press Measure. This finds how far the camera leans back. Measure again if you tip the screen.') + `<div id="side">${side()}</div>` + foot(live() ? `<button type="button" class="main" data-a="level"${busy ? ' disabled' : ''}>Measure</button>` : cam);
  };
  const collect = async () => { busy = true; said = 'Hold still'; bad = false; draw(); watch.faces.length = 0; await new Promise((r) => setTimeout(r, 1300)); busy = false; return watch.faces.slice(); };
  d.onclick = async (e) => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-a]')?.dataset.a; if (!a) return; said = ''; bad = false;
    if (a === 'close') { d.close(); return; } if (a === 'back') step--; if (a === 'next') { if (step === 2) { d.close(); return; } step++; }
    if (a === 'cam') { await watch.start(); if (watch.state === 'failed') { said = watch.why; bad = true; } }
    if (a === 'card') { cal.measured.display = true; save(); step = 1; }
    if (a === 'paper') { const r = solveDistance(await collect(), PAPER_MM[paper], cal.ipd, watch.aspect); if (r) { cal.focal = r.focal; cal.faceRatio = r.faceRatio; cal.measured.distance = true; save(); step = 2; } else { said = 'That reading was not steady. Keep your whole face in view, look at the camera and try again.'; bad = true; } }
    if (a === 'level') { const f = (await collect()).filter((x) => x.eyes), y = median(f.map((x) => (x.eyes![0][1] + x.eyes![1][1]) / 2)); if (f.length > 8) { const t = solveTilt(y, cal.focal, watch.aspect); if (Math.abs(t) < 0.8) { cal.tilt = t; cal.measured.tilt = true; save(); d.close(); return; } } said = 'Your eyes were not in view for long enough. Try again.'; bad = true; }
    draw();
  };
  d.oninput = (e) => {
    const t = e.target as HTMLInputElement;
    if (t.id === 'card') { cal.mmPerPx = CARD_MM / Number(t.value); const c = $('.card') as HTMLElement; c.style.width = `${t.value}px`; c.style.height = `${53.98 / cal.mmPerPx}px`; save(); }
    if (t.id === 'paper') paper = t.value as 'a4'; if (t.id === 'ipd') { const v = Number(t.value); if (v >= 45 && v <= 80) { cal.ipd = v; save(); } }
  };
  const tick = () => { const s = d.querySelector('#side'); if (s) s.innerHTML = side(); raf = window.setTimeout(tick, 100); };
  d.onclose = () => { clearTimeout(raf); };
  draw(); d.showModal(); tick();
}
