import type { Vec3 } from '../geometry/math.ts';

/** A made-up viewer who sways, leans in, and with `hands` pinches what is in the middle, pulls it closer and lets go. */
export function viewer(aim: () => Vec3, what: string) {
  return (t: number): { eye: Vec3; yaw: number; hands?: { at: Vec3; gap: number; twist: number; side: string }[] } => {
    const o = aim(), eye: Vec3 = [o[0] + 150 * Math.sin(t * 0.8), o[1] + 40 + 45 * Math.sin(t * 0.53), 600 - 90 * Math.sin(t * 0.31)], yaw = 0.25 * Math.sin(t * 0.8); if (what !== 'hands') return { eye, yaw };
    // The hand stays where it is in the room while the head sways, as a real one does.
    const u = t % 8, k = Math.min(1, Math.max(0, (u - 2) / 2)), t1 = t - u + 1.4, x = o[0] + 150 * Math.sin(t1 * 0.8), y = o[1] + 40 + 45 * Math.sin(t1 * 0.53), z = 600 - 90 * Math.sin(t1 * 0.31), side = Math.floor(t / 8) % 2 ? -1 : 1;
    const at: Vec3 = [o[0] + (x - o[0]) * 0.62 + side * 22 * k, o[1] + (y - o[1]) * 0.62 + side * 9 * k, z * 0.62 + side * 25 * k]; return { eye, yaw, hands: [{ at, gap: u > 1.2 && u < 5 ? 12 : 58, twist: 0.5 * k * side, side: 'right' }] };
  };
}

/**
 * A video of a drawn person who sways, raises an open hand, pinches, moves and lets go. Unlike `viewer`, nothing is
 * known in advance: the real tracker has to find the eyes and fingers in the pictures, as it does with a camera.
 */
export function drawnCamera(): { stream: MediaStream; truth: () => { hand: string; x: number; y: number } } {
  const W = 1280, H = 720, c = document.createElement('canvas'), g = c.getContext('2d')!, t0 = performance.now(); c.width = W; c.height = H; let now = { hand: '', x: 0, y: 0 };
  const put = (e: string, s: number, x: number, y: number) => { g.font = `${s}px "Apple Color Emoji"`; g.fillText(e, x, y); };
  const draw = () => {
    const t = (performance.now() - t0) / 1000, u = t % 8, k = Math.min(1, Math.max(0, (u - 3) / 2)), x = 640 + 90 * Math.sin(t * 0.7), shut = u > 2 && u < 6; now = { hand: shut ? 'pinched' : 'open', x: 860 - 90 * k, y: 440 - 30 * k };
    g.fillStyle = '#8a9298'; g.fillRect(0, 0, W, H); g.textAlign = 'center'; g.textBaseline = 'middle'; put('\u{1F469}\u{1F3FC}', 320, x, 220); put(shut ? '\u{1F44C}\u{1F3FC}' : '\u{270B}\u{1F3FC}', 460, now.x, now.y);
  };
  draw(); setInterval(draw, 1000 / 30); return { stream: c.captureStream(30), truth: () => now };
}
