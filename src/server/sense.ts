import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * On-device perception through macOS frameworks: Vision for faces and hands, Speech for
 * transcription. The helper is compiled from native/sense.swift the first time it is needed.
 * It never opens the camera or microphone itself. It only sees frames the page chooses to send.
 */
const SRC = fileURLToPath(new URL('../../native/sense.swift', import.meta.url));
const DIR = fileURLToPath(new URL('../../.build/', import.meta.url));
const BIN = DIR + 'holodeck-sense';

let child: ChildProcess | null = null, building: Promise<void> | null = null;
const waiting: { ok: (v: any) => void; no: (e: Error) => void }[] = [];

export const senseSupported = () => process.platform === 'darwin';

export function buildSense(): Promise<void> {
  if (existsSync(BIN) && statSync(BIN).mtimeMs > statSync(SRC).mtimeMs) return Promise.resolve();
  building ??= new Promise<void>((ok, no) => {
    mkdirSync(DIR, { recursive: true });
    execFile('swiftc', ['-O', '-parse-as-library', SRC, '-o', BIN], (e, _out, err) => {
      building = null;
      if (!e) return ok();
      no(new Error(/ENOENT/.test(String(e)) ? 'Camera tracking needs the Swift compiler. Run: xcode-select --install' : `The tracking helper did not compile: ${err.split('\n').find((l) => /error/.test(l)) ?? e.message}`));
    });
  });
  return building;
}

async function start(): Promise<ChildProcess> {
  if (child) return child;
  await buildSense();
  if (child) return child;
  const p = spawn(BIN, [], { stdio: ['pipe', 'pipe', 'inherit'] });
  let buf = '';
  p.stdout!.setEncoding('utf8').on('data', (s: string) => {
    buf += s;
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      const w = waiting.shift();
      try { w?.ok(JSON.parse(line)); } catch { w?.no(new Error('The tracking helper sent an unreadable reply.')); }
    }
  });
  const gone = () => { if (child === p) child = null; for (const w of waiting.splice(0)) w.no(new Error('The tracking helper stopped. It restarts on the next frame.')); };
  p.on('exit', gone).on('error', gone);
  p.stdin!.on('error', () => {});
  child = p;
  return p;
}

/** Send one request: 'F' for a video frame (RGBA), 'S' for speech (WAV). */
export async function sense(kind: 'F' | 'S', a: number, b: number, body: Buffer): Promise<any> {
  const p = await start(), head = Buffer.alloc(16);
  head.write(kind, 0, 'latin1'); head.writeUInt32LE(a, 4); head.writeUInt32LE(b, 8); head.writeUInt32LE(body.length, 12);
  return new Promise((ok, no) => { waiting.push({ ok, no }); p.stdin!.write(head); p.stdin!.write(body); });
}
export const stopSense = () => child?.kill();
