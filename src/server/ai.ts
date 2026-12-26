import { brief, schema, type Request } from '../ask/brief.ts';

/**
 * Optional language model for requests the built-in grammar does not cover.
 * HOLODECK_AI=ollama (default) uses a model already installed on this machine. =claude sends the request and a text
 * description of the scene to Anthropic, and only when asked for by name. =off uses neither. Images and sound are never sent.
 */
const MODE = (process.env.HOLODECK_AI ?? 'ollama').toLowerCase(), OLLAMA = 'http://127.0.0.1:11434', CLAUDE = 'claude-opus-5-6';
export interface AiStatus { provider: 'off' | 'ollama' | 'claude'; model?: string; why?: string }
let seen: { at: number; s: AiStatus } | null = null;

export async function aiStatus(): Promise<AiStatus> {
  if (seen && Date.now() - seen.at < 15000) return seen.s;
  const s = await look(); seen = { at: Date.now(), s }; return s;
}
async function look(): Promise<AiStatus> {
  if (MODE === 'claude') { try { await import('@anthropic-ai/sdk' as string); return { provider: 'claude', model: CLAUDE }; } catch { return { provider: 'off', why: 'HOLODECK_AI=claude needs the Anthropic SDK. Run: npm install @anthropic-ai/sdk' }; } }
  if (MODE !== 'ollama') return { provider: 'off' };
  try {
    const { models } = await (await fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(1500) })).json() as { models: { name: string; size: number; remote_host?: string }[] };
    // Ollama also lists models that run on its servers. Those would send the request away from this machine.
    const local = models.filter((m) => !m.remote_host && !/cloud/.test(m.name) && !/embed/.test(m.name) && m.size > 5e8), want = process.env.HOLODECK_OLLAMA_MODEL;
    const pick = want ? local.find((m) => m.name === want) : local.filter((m) => m.size < 12e9).sort((a, b) => Number(/qwen|gemma|llama|mistral/.test(b.name)) - Number(/qwen|gemma|llama|mistral/.test(a.name)) || a.size - b.size)[0];
    return pick ? { provider: 'ollama', model: pick.name } : { provider: 'off', why: want ? `Ollama has no local model called ${want}.` : 'Ollama is running but has no local language model.' };
  } catch { return { provider: 'off', why: 'Ollama is not running, so only built-in commands work.' }; }
}

export async function interpret(r: Request): Promise<{ say?: string; ops?: unknown[]; error?: string; ms?: number; model?: string }> {
  if (typeof r?.text !== 'string' || !r.text.trim() || r.text.length > 500 || !Array.isArray(r.scene?.ops) || !Array.isArray(r.scene?.things) || !Array.isArray(r.scene?.dials)) throw Object.assign(new Error('That request is not complete.'), { status: 400 });
  const s = await aiStatus(); if (s.provider === 'off') return { error: s.why ?? '' };
  const t = Date.now(), { system, user } = brief(r), shape = schema(r.scene.ops.map(String), (r.scene.kinds ?? []).map(String), r.scene.dials.map((d: any) => String(d.key)));
  try {
    const text = s.provider === 'claude' ? await claude(system, user, shape) : await ollama(s.model!, system, user, shape);
    const o = JSON.parse(text); return { say: String(o.say ?? ''), ops: Array.isArray(o.ops) ? o.ops : [], ms: Date.now() - t, model: s.model };
  } catch (e) { return { error: (e as Error).name === 'TimeoutError' ? 'The language model took too long.' : e instanceof SyntaxError ? 'The language model gave an unreadable answer.' : (e as Error).message, ms: Date.now() - t }; }
}
async function ollama(model: string, system: string, user: string, format: object): Promise<string> {
  const res = await fetch(`${OLLAMA}/api/chat`, { method: 'POST', signal: AbortSignal.timeout(45000), body: JSON.stringify({ model, stream: false, think: false, format, keep_alive: '15m', options: { temperature: 0, num_ctx: 6144, num_predict: 500 }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }) });
  const o = await res.json() as any; if (!res.ok) throw new Error(o.error ?? 'Ollama could not answer.'); return o.message.content;
}
async function claude(system: string, user: string, shape: object): Promise<string> {
  const { default: Anthropic } = await import('@anthropic-ai/sdk' as string), client = new Anthropic({ timeout: 45000 });
  const m = await client.beta.messages.create({ model: CLAUDE, max_tokens: 4000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', output_config: { effort: 'low', format: { type: 'json_schema', schema: shape } }, system, messages: [{ role: 'user', content: user }] });
  if (m.stop_reason === 'refusal') throw new Error('Claude declined that request.');
  if (m.stop_reason === 'schema_enforcement_failed' || m.stop_reason === 'max_tokens') throw new Error('Claude did not finish its answer. Try again.');
  return m.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
}
