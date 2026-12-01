import { callbackAnswer } from '../public/core.js';
import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function phoneAnswer(text = '') {
  const clean = String(text).toLocaleLowerCase('cs').normalize('NFD').replace(/\p{M}/gu,'').replace(/[.,!?]/gu,'').trim().replace(/\s+/gu,' ');
  if (['prijmout hovor','prijmi hovor','zvedni telefon'].includes(clean)) return true;
  if (['odmitnout hovor','odmitni hovor','nebrat','nezvedat'].includes(clean)) return false;
  return callbackAnswer(text);
}

export class WakeService {
  constructor(emit, store) { this.emit = emit; this.store = store; this.process = null; this.retry = null; this.delay = 2000; this.status = 'not_configured'; this.pauseReasons = new Set(); this.label = 'Lokální detektor není nastavený'; }
  getState() { return { status: this.status, label: this.label, configured: Boolean(process.env.WAKE_PYTHON && process.env.WAKE_MODEL_PATH), paused:this.paused, waitingForAnswer:!!this.answer, answerReady:!!this.answer?.ready, lastAnswer:this.lastAnswer ?? null }; }
  start() {
    clearTimeout(this.retry);
    if (this.process) return this.getState();
    if (!process.env.WAKE_PYTHON || !process.env.WAKE_MODEL_PATH) throw new Error('Nastavte WAKE_PYTHON a WAKE_MODEL_PATH podle README. Detektor musí mít místní model.');
    this.status = 'starting'; this.label = 'Spouštím lokální detektor';
    const czech = statSync(process.env.WAKE_MODEL_PATH, { throwIfNoEntry: false })?.isDirectory() === true;
    const adapter = czech ? '../scripts/wake-cs.py' : '../scripts/wakeword.py';
    const child = spawn(process.env.WAKE_PYTHON, [fileURLToPath(new URL(adapter, import.meta.url)), '--model', process.env.WAKE_MODEL_PATH], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, OPENAI_API_KEY: '', OPENROUTER_API_KEY: '', ELEVENLABS_API_KEY: '', PYTHONUNBUFFERED: '1' } });
    this.process = child;
    this.czech = czech;
    child.stdin.on('error', () => {});
    if (this.paused && czech) child.stdin.write('pause\n');
    let buffer = '';
    child.stdout.on('data', chunk => {
      buffer += chunk.toString();
      if (buffer.length > 32000) buffer = '';
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
        try {
          const event = JSON.parse(line);
          if (this.process !== child) continue;
          if (event.type === 'ready') { this.delay = 2000; this.status = 'listening'; this.label = event.model; this.emit('wake-status', this.getState()); }
          if (event.type === 'local-command' && czech && !this.paused && !this.answer &&
              ['open_gallery','close_gallery','pause_media','play_meteor',
               'open_calendar','close_calendar','snooze_calendar','dismiss_calendar'].includes(event.action)) this.emit('local-command', {action:event.action});
          if (event.type === 'answer-ready') this.answerReady(event);
          if (event.type === 'callback-heard') this.heardAnswer(event);
          if (event.type === 'wake' && !this.paused && !this.answer) this.emit('wake', { source: 'local-model', model: event.model, ...(czech ? {profile:event.profile,direction:event.direction} : {}) });
          if (event.type === 'error') { this.status = 'error'; this.label = 'Detektor nelze spustit. Zkontrolujte model a mikrofon.'; this.emit('wake-status', this.getState()); }
        } catch { /* only structured events are accepted */ }
      }
    });
    child.stderr.on('data', () => {});
    child.on('error', () => { if (this.process !== child) return; this.status = 'error'; this.label = 'Lokální detektor nelze spustit'; this.emit('wake-status', this.getState()); });
    child.once('close', () => {
      if (this.process !== child) return;
      this.process = null;
      this.answer?.finish(null);
      this.status = 'error';
      this.label = 'Detektor není dostupný. Znovu zkouším mikrofon a model.';
      this.emit('wake-status', this.getState());
      if (this.store.config.wakeEnabled) {
        this.retry = setTimeout(() => this.start(), this.delay);
        this.delay = Math.min(this.delay * 2, 60000);
      }
    });
    return this.getState();
  }
  listenForAnswer(signal, {kind='callback', timeoutMs=30000, onReady=()=>{}, onUnclear=()=>{}} = {}) {
    if (signal.aborted || this.answer || this.paused || !this.czech ||
        this.status !== 'listening' || !this.process?.stdin.writable) return Promise.resolve(null);
    const id = randomUUID();
    return new Promise(resolve => {
      const cancel = () => finish(null);
      let timer = setTimeout(cancel, 5000); // Detect a stalled microphone before claiming to listen.
      const finish = answer => {
        if (this.answer?.id !== id) return;
        this.answer = null;
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        if (this.process?.stdin.writable) this.process.stdin.write(this.paused ? 'pause\n' : 'resume\n');
        resolve(answer);
      };
      this.answer = {id, finish, kind, ready:false, onUnclear, arm:()=>{
        clearTimeout(timer); timer=setTimeout(cancel,timeoutMs); onReady();
      }};
      signal.addEventListener('abort', cancel, {once:true});
      this.process.stdin.write((kind === 'phone' ? 'phone-answer ' : 'answer ')+id+'\n');
    });
  }
  answerReady(event) {
    if (!this.answer || event.id !== this.answer.id || this.answer.ready) return;
    this.answer.ready=true;
    this.answer.arm();
  }
  heardAnswer(event) {
    if (!this.answer?.ready || event.id !== this.answer.id || typeof event.text !== 'string') return;
    const answer = this.answer.kind === 'phone' ? phoneAnswer(event.text) : callbackAnswer(event.text);
    const accepted=event.accepted !== false;
    this.lastAnswer={at:new Date().toISOString(),kind:this.answer.kind,outcome:!accepted?'low_confidence':answer===null?'unclear':answer?'yes':'no',confidence:event.confidence ?? null};
    if (accepted && answer !== null) this.answer.finish(answer);
    else this.answer.onUnclear();
  }
  get paused() { return this.pauseReasons.size > 0; }
  pause(paused, reason = 'manual') {
    const before = this.paused;
    if (paused) this.pauseReasons.add(reason);
    else this.pauseReasons.delete(reason);
    if (this.paused && this.answer) this.answer.finish(null);
    else if (before !== this.paused && this.czech && this.process?.stdin.writable) this.process.stdin.write(paused ? 'pause\n' : 'resume\n');
    return this.getState();
  }
  stop() { this.answer?.finish(null); clearTimeout(this.retry); this.delay = 2000; this.label = 'Lokální detektor je zastavený'; this.process?.kill('SIGTERM'); this.process = null; this.status = 'stopped'; return this.getState(); }
}
