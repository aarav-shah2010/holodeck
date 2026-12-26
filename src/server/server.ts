import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sense, senseSupported, stopSense } from './sense.ts';
import { aiStatus, interpret } from './ai.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url)), PORT = Number(process.env.PORT ?? 4620);
const TYPES: Record<string, string> = { '.html': 'text/html', '.ts': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wgsl': 'text/plain', '.svg': 'image/svg+xml', '.glb': 'model/gltf-binary' };
const OPEN = ['index.html', 'src/app/', 'src/ask/', 'src/core/', 'src/geometry/', 'src/io/', 'src/scene/', 'src/render/', 'assets/'];
const cache = new Map<string, { at: number; body: Buffer }>();

async function body(req: IncomingMessage, max: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let n = 0;
  for await (const c of req) { n += c.length; if (n > max) throw Object.assign(new Error('That request is too large.'), { status: 413 }); parts.push(c); }
  return Buffer.concat(parts);
}
const send = (res: ServerResponse, code: number, o: unknown) => { const s = JSON.stringify(o); res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(s); };

/** Only this machine, and only pages this server delivered, may call the API. */
function trusted(req: IncomingMessage): boolean {
  const host = req.headers.host ?? '', origin = req.headers.origin;
  return /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) && (!origin || origin === `http://${host}`) && req.headers['sec-fetch-site'] !== 'cross-site';
}

async function api(req: IncomingMessage, res: ServerResponse, url: URL) {
  if (url.pathname === '/api/status') return send(res, 200, { sense: senseSupported(), ai: await aiStatus() });
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST.' });
  if (url.pathname === '/api/frame') {
    if (!senseSupported()) return send(res, 501, { error: 'Camera tracking uses macOS Vision and is not available on this system.' });
    const w = Number(url.searchParams.get('w')), h = Number(url.searchParams.get('h'));
    if (!(w > 0 && w <= 1920 && h > 0 && h <= 1080)) return send(res, 400, { error: 'Bad frame size.' });
    return send(res, 200, await sense('F', w, h, await body(req, w * h * 4)));
  }
  if (url.pathname === '/api/speech') {
    if (!senseSupported()) return send(res, 501, { error: 'Local transcription uses macOS Speech and is not available on this system.' });
    return send(res, 200, await sense('S', 0, 0, await body(req, 8 << 20)));
  }
  if (url.pathname === '/api/interpret') return send(res, 200, await interpret(JSON.parse((await body(req, 256 << 10)).toString())));
  send(res, 404, { error: 'No such endpoint.' });
}

async function file(res: ServerResponse, path: string) {
  const rel = normalize(decodeURIComponent(path === '/' ? '/index.html' : path)).replace(/^[/\\]+/, '').split(sep).join('/');
  if (rel.includes('..') || !OPEN.some((o) => rel === o || (o.endsWith('/') && rel.startsWith(o)))) { res.writeHead(404).end('Not found'); return; }
  const full = join(ROOT, rel), at = (await stat(full)).mtimeMs, hit = cache.get(full);
  let data = hit && hit.at === at ? hit.body : null;
  if (!data) {
    data = await readFile(full);
    if (rel.endsWith('.ts')) data = Buffer.from(stripTypeScriptTypes(data.toString('utf8')));
    cache.set(full, { at, body: data });
  }
  res.writeHead(200, { 'content-type': `${TYPES[extname(rel)] ?? 'application/octet-stream'}; charset=utf-8`, 'cache-control': 'no-cache', 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp', 'permissions-policy': 'camera=(self), microphone=(self)' }).end(data);
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const run = url.pathname.startsWith('/api/') ? (trusted(req) ? api(req, res, url) : Promise.resolve(send(res, 403, { error: 'Only the Holodeck page may use this.' }))) : file(res, url.pathname);
  run.catch((e) => { if (res.headersSent) { res.end(); return; } if (e.code === 'ENOENT') res.writeHead(404).end('Not found'); else send(res, e.status ?? 500, { error: e.message }); });
});
server.on('error', (e: NodeJS.ErrnoException) => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is busy. Start with PORT=4621 npm start` : e.message); process.exit(1); });
server.listen(PORT, '127.0.0.1', () => console.log(`Holodeck is at http://localhost:${PORT}`));
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => { stopSense(); process.exit(0); });
