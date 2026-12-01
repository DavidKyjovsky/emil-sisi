import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const sink = '@DEFAULT_AUDIO_SINK@';

async function mixer(...args) {
  try {
    const { stdout } = await execute('wpctl', args, { timeout: 3000, env: { ...process.env, LC_ALL: 'C' } });
    return stdout;
  } catch {
    throw new Error('Reproduktor teď neodpovídá. Hlasitost se nepodařilo ověřit.');
  }
}

async function speakerState(command=mixer) {
  const output = await command('get-volume', sink);
  const match = /^Volume:\s+([\d.]+)/m.exec(output);
  if (!match || !Number.isFinite(Number(match[1]))) throw new Error('Hlasitost reproduktoru se nepodařilo přečíst.');
  return {level:Number(match[1]),muted:output.includes('[MUTED]')};
}

export function systemMixerEnabled() {
  return process.platform === 'linux' && process.env.SISI_VOLUME_BACKEND === 'wireplumber';
}

export class VolumeControl {
  constructor(store, emit, {hardware=systemMixerEnabled, command=mixer} = {}) {
    this.store = store;
    this.emit = emit;
    this.pending = Promise.resolve();
    this.hardware=hardware;this.command=command;
    store.db.exec('CREATE TABLE IF NOT EXISTS ringing_volume (id INTEGER PRIMARY KEY CHECK(id=1), owner TEXT NOT NULL, level REAL NOT NULL, muted INTEGER NOT NULL)');
  }

  enqueue(operation) {
    const next = this.pending.then(operation);
    this.pending = next.catch(() => {});
    return next;
  }

  change(options) { return this.enqueue(()=>this.apply(options)); }

  ring(id) {
    return this.enqueue(async()=>{
      if (!this.hardware()) return;
      let saved=this.store.db.prepare('SELECT * FROM ringing_volume WHERE id=1').get();
      if (saved && saved.owner!==id) {await this.restoreSaved(saved);saved=null;}
      if (!saved) {
        const state=await speakerState(this.command);
        this.store.db.prepare('INSERT INTO ringing_volume (id,owner,level,muted) VALUES (1,?,?,?)').run(id,state.level,Number(state.muted));
      }
      // Save recovery state before touching the system mixer; never persist 100% as the user's setting.
      await this.command('set-volume','--limit','1',sink,'100%');
      await this.command('set-mute',sink,'0');
      this.emit('ring-volume',{active:true,level:1});
    });
  }

  async restoreSaved(saved) {
    if (this.hardware()) {
      await this.command('set-volume',sink,String(saved.level));
      await this.command('set-mute',sink,saved.muted?'1':'0');
    }
    this.store.db.prepare('DELETE FROM ringing_volume WHERE id=1 AND owner=?').run(saved.owner);
    this.emit('ring-volume',{active:false,level:saved.muted?0:saved.level});
  }

  restoreRing(id) {
    return this.enqueue(async()=>{
      const saved=this.store.db.prepare('SELECT * FROM ringing_volume WHERE id=1').get();
      if (!saved || (id && saved.owner!==id)) return;
      await this.restoreSaved(saved);
      clearTimeout(this.restoreTimer);
    }).catch(error=>{
      // Keep the durable snapshot and retry if the speaker was temporarily unplugged.
      if(!this.closed) {
        clearTimeout(this.restoreTimer);
        this.restoreTimer=setTimeout(()=>this.restoreRing(id).catch(()=>{}),3000);
        this.restoreTimer.unref();
      }
      throw error;
    });
  }

  async close() {
    this.closed=true;clearTimeout(this.restoreTimer);
    await this.restoreRing().catch(()=>{});
  }

  async apply({ level, direction }) {
    const hardware = this.hardware();
    if (direction !== undefined) {
      if (!['louder', 'quieter'].includes(direction)) throw new Error('Neznámý směr změny hlasitosti.');
      const state = hardware ? await speakerState(this.command) : null;
      const current = state ? (state.muted?0:state.level) : this.store.config.volume;
      const step = direction === 'louder' ? 10 : -10;
      level = Math.max(0, Math.min(100, Math.round(current * 100) + step)) / 100;
    }
    if (!Number.isFinite(level) || level < 0 || level > 1) throw new Error('Hlasitost musí být 0 až 1.');
    if (hardware) {
      await this.command('set-volume', '--limit', '1', sink, Math.round(level * 100) + '%');
      if (level > 0) await this.command('set-mute', sink, '0');
      const state=await speakerState(this.command);
      level = Math.max(0, Math.min(1, state.muted?0:state.level));
    }
    // An explicit volume adjustment during ringing becomes the requested post-call level.
    this.store.db.prepare('UPDATE ringing_volume SET level=?,muted=0 WHERE id=1').run(level);
    await this.store.update({ volume: level });
    this.emit('volume', { level });
    return { ok: true, level, percent: Math.round(level * 100) };
  }
}
