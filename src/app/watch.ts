import type { Vec3 } from '../geometry/math.ts';
import { cameraAt, type Calibration } from '../core/calibration.ts';
import { HEAD, Tracker } from '../core/filter.ts';
import { Gestures, type GestureEvent, type Grip } from '../core/gestures.ts';
import { eyePosition, handPose, median, type Face, type Hand } from '../core/pose.ts';
import { faceAt, gauss, handAt, rng } from '../core/synthetic.ts';

export interface WatchStats { fps: number; latency: number; detect: number; jitter: number; hands: number }
/**
 * Watches the viewer. Frames go to the local helper, which returns where the eyes, mouth and hands are.
 * Everything after that, from landmarks to eye position to gestures, is the same for a real and a simulated viewer.
 */
export class Watch {
  state: 'off' | 'starting' | 'live' | 'lost' | 'failed' = 'off'; why = ''; simulated = false; faces: Face[] = []; aspect = 16 / 9; stats: WatchStats = { fps: 0, latency: 0, detect: 0, jitter: 0, hands: 0 };
  onGesture: (e: GestureEvent) => void = () => {}; onState: () => void = () => {};
  private head = new Tracker(HEAD); private hands = new Gestures(); private cal: () => Calibration; private stream: MediaStream | null = null; private video = document.createElement('video'); private busy = 0; private run = 0; private timer = 0; private late: number[] = []; private times: number[] = []; private still: Vec3[] = [];
  constructor(cal: () => Calibration) { this.cal = cal; this.video.muted = true; this.video.playsInline = true; }
  private set(s: Watch['state'], why = '') { if (s !== this.state || why !== this.why) { this.state = s; this.why = why; this.onState(); } }

  /** `other` stands in for the camera, so that everything after it can be tested without one. */
  async start(other?: MediaStream) {
    if (this.state === 'live' || this.state === 'starting') return; const run = ++this.run; this.simulated = false; this.set('starting');
    try {
      this.stream = other ?? await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60, min: 24 }, facingMode: 'user' }, audio: false });
      if (run !== this.run) { this.stream.getTracks().forEach((t) => t.stop()); return; }
      this.stream.getVideoTracks()[0].addEventListener('ended', () => { this.stop(); this.set('failed', 'The camera was disconnected.'); });
      this.video.srcObject = this.stream; await this.video.play();
    } catch (e) { const n = (e as Error).name; this.stop(); this.set('failed', n === 'NotAllowedError' ? 'The browser may not use the camera. Allow it in the address bar, or keep using the pointer.' : n === 'NotFoundError' ? 'No camera was found. The pointer moves your viewpoint instead.' : n === 'NotReadableError' ? 'Another app is using the camera.' : `The camera did not start: ${(e as Error).message}`); return; }
    const W = 640, H = Math.max(2, Math.round(W * this.video.videoHeight / this.video.videoWidth / 2) * 2); this.aspect = W / H;
    const g = new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true })!; let wrong = 0;
    const next = () => { if (run === this.run) this.video.requestVideoFrameCallback(frame); };
    const frame = async (now: number, meta: VideoFrameCallbackMetadata) => {
      next(); if (this.busy > 0) return; this.busy++;
      // When the camera does not say when it saw this frame, assume a typical 30 ms before it was handed over.
      const seen = (meta.captureTime ?? now - 30) / 1000;
      try {
        g.drawImage(this.video, 0, 0, W, H); const t0 = performance.now(), r = await fetch(`/api/frame?w=${W}&h=${H}`, { method: 'POST', body: g.getImageData(0, 0, W, H).data }), o = await r.json();
        if (run !== this.run) return; if (!r.ok) throw Object.assign(new Error(o.error), { fatal: r.status === 501 || /compil/i.test(o.error) }); wrong = 0; this.take(o.face ?? null, o.hands ?? [], seen, performance.now() / 1000, performance.now() - t0);
      } catch (e) { if (run === this.run && ((e as any).fatal || ++wrong > 20)) { this.stop(); this.set('failed', (e as Error).message || 'Tracking stopped answering.'); } } finally { this.busy--; }
    };
    next(); this.set('lost', 'Looking for you');
  }
  /** Moves an imaginary viewer in front of an imaginary camera, noise and delay included. For testing and showing without a camera. */
  simulate(path: (t: number) => { eye: Vec3; yaw?: number; hands?: { at: Vec3; gap: number; twist: number; side: string }[] }) {
    this.stop(); const run = ++this.run, r = rng(5), t0 = performance.now() / 1000; this.simulated = true; this.aspect = 16 / 9; this.set('live');
    const tick = () => { if (run !== this.run) return; const seen = performance.now() / 1000, p = path(seen - t0), c = this.cal(), sim = { ...c, tilt: c.tilt }; const n = 0.45 / 640, face = faceAt(p.eye, sim, p.yaw ?? 0, 0, r, n, cameraAt(c, screen.height)), hands = (p.hands ?? []).map((h) => handAt(h.at, h.gap, h.twist, sim, h.side, r, n * 2, cameraAt(c, screen.height))); setTimeout(() => { if (run === this.run) this.take(face, hands, seen, performance.now() / 1000, 10); }, 45 + 6 * Math.abs(gauss(r))); };
    this.timer = window.setInterval(tick, 1000 / 30); tick();
  }
  stop() { this.run++; clearInterval(this.timer); this.stream?.getTracks().forEach((t) => t.stop()); this.stream = null; this.video.srcObject = null; this.head.reset(); this.simulated = false; this.busy = 0; for (const e of this.hands.push([], performance.now() / 1000, performance.now() / 1000 + 9)) this.onGesture(e); this.set('off'); }

  private take(face: Face | null, hands: Hand[], seen: number, now: number, ms: number) {
    const cal = this.cal(), cam = cameraAt(cal, screen.height), eye = face ? eyePosition(face, cal, cam, this.aspect) : null;
    if (face) { this.faces.push(face); if (this.faces.length > 45) this.faces.shift(); }
    if (eye) { this.head.push(eye, seen, now); this.set('live'); this.still.push(eye); if (this.still.length > 30) this.still.shift(); } else if (now - this.head.last > 0.8) this.set('lost', 'I can\'t see you. Is there light on your face?');
    const poses = hands.filter((h) => h.confidence > 0.3).map((h) => handPose(h, cal, cam, this.aspect)).filter((x) => x !== null);
    for (const e of this.hands.push(poses, seen, now)) this.onGesture(e);
    this.times.push(now); while (this.times[0] < now - 2) this.times.shift(); this.late.push((now - seen) * 1000); if (this.late.length > 60) this.late.shift();
    const steps = this.still.slice(2).map((p, i) => Math.hypot(p[0] - 2 * this.still[i + 1][0] + this.still[i][0], p[1] - 2 * this.still[i + 1][1] + this.still[i][1]) / 2.45);
    this.stats = { fps: this.times.length / 2, latency: median(this.late), detect: ms, jitter: median(steps) || 0, hands: poses.length };
  }
  /** Eye position relative to the display centre, for the moment `t` when a frame will be seen. */
  eye(t: number): Vec3 | null { return this.state === 'live' && t - this.head.last < 0.8 ? this.head.at(t) : null; }
  grips(t: number): Grip[] { return this.state === 'off' ? [] : this.hands.grips(t); }
}
