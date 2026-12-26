/** Records while held, and turns the recording into text on this machine. The microphone is closed as soon as you let go. */
export class Listen {
  state: 'off' | 'opening' | 'on' | 'thinking' = 'off'; level = 0; onState: () => void = () => {};
  private ctx: AudioContext | null = null; private stream: MediaStream | null = null; private data: Float32Array[] = []; private gone = false;
  private set(s: Listen['state']) { this.state = s; this.onState(); }
  async start(other?: MediaStream): Promise<void> {
    if (this.state !== 'off') return; this.set('opening'); this.data = []; this.gone = false;
    try {
      this.stream = other ?? await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      if (this.gone) { this.close(); this.set('off'); return; }
      this.ctx = new AudioContext({ sampleRate: 16000 });
      await this.ctx.audioWorklet.addModule(URL.createObjectURL(new Blob(['registerProcessor("tap", class extends AudioWorkletProcessor { process(i) { if (i[0][0]) this.port.postMessage(i[0][0].slice()); return true; } })'], { type: 'text/javascript' })));
      const tap = new AudioWorkletNode(this.ctx, 'tap', { numberOfOutputs: 0 }); tap.port.onmessage = (e) => { const d = e.data as Float32Array; this.data.push(d); this.level = this.level * 0.8 + 0.2 * Math.min(1, Math.hypot(...d) / Math.sqrt(d.length) * 8); if (this.data.length > 16000 * 30 / 128) this.data.shift(); };
      this.ctx.createMediaStreamSource(this.stream).connect(tap); this.set('on');
    } catch (e) { this.close(); this.set('off'); throw new Error((e as Error).name === 'NotAllowedError' ? 'The browser may not use the microphone. You can type instead.' : (e as Error).name === 'NotFoundError' ? 'No microphone was found. You can type instead.' : `The microphone did not start: ${(e as Error).message}`); }
  }
  private close() { this.stream?.getTracks().forEach((t) => t.stop()); this.stream = null; void this.ctx?.close(); this.ctx = null; this.level = 0; }
  /** Returns what was said, or an empty string for silence. */
  async stop(): Promise<string> {
    if (this.state === 'opening') { this.gone = true; return ''; } if (this.state !== 'on') return '';
    this.close(); const n = this.data.reduce((s, d) => s + d.length, 0); if (n < 16000 * 0.25) { this.set('off'); return ''; }
    this.set('thinking'); try { return await transcribe(wav(this.data, n)); } finally { this.set('off'); }
  }
}
export async function transcribe(body: ArrayBuffer): Promise<string> { const r = await fetch('/api/speech', { method: 'POST', body }), o = await r.json(); if (!r.ok || o.error) throw new Error(o.error ?? 'That could not be transcribed.'); return String(o.text ?? '').trim(); }
export function wav(parts: Float32Array[], n: number, rate = 16000): ArrayBuffer {
  const b = new ArrayBuffer(44 + n * 2), v = new DataView(b), s = (o: number, t: string) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  s(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); s(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); s(36, 'data'); v.setUint32(40, n * 2, true);
  let o = 44; for (const p of parts) for (const x of p) { v.setInt16(o, Math.max(-1, Math.min(1, x)) * 32767, true); o += 2; } return b;
}
/** Speaks with a voice installed on this machine. Voices that send text elsewhere are never used. */
export function speak(text: string) {
  const v = speechSynthesis.getVoices().filter((x) => x.localService && x.lang.startsWith('en')); if (!v.length) return;
  speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.voice = v.find((x) => /Samantha|Ava|Zoe|Daniel|Serena/.test(x.name)) ?? v.find((x) => x.default) ?? v[0]; u.rate = 1.04; speechSynthesis.speak(u);
}
