import {defaultContacts,validateContacts} from '../public/contacts.js';
import { Medicines } from './medicines.mjs';
import { Notebook } from './notebook.mjs';
import { Calendar } from './calendar.mjs';
import { guidanceDefaults } from './guidance.mjs';
import { Knowledge } from './knowledge.mjs';
import { existsSync } from 'node:fs';
import { systemMixerEnabled } from './volume.mjs';
import { chmod, mkdir, open, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ConversationHistory } from './history.mjs';
import { Gallery } from './gallery.mjs';
import { profiles } from '../public/core.js';

export const defaults = Object.freeze({
  contacts:defaultContacts, setupComplete:false, helpText:"Váš blízký volá o pomoc. Prosím, ozvěte se.", ...guidanceDefaults, autoFactsEnabled:true, followupEnabled:true, ...profiles.emil, provider: 'demo', model: 'gpt-6.1-sol',
  realtimeModel: 'gpt-realtime-2.1', volume: 0.7, photoDescriptionsEnabled: true,
  idleSeconds: 45, maxSessionMinutes: 15, spokenDemo: true, wakeEnabled: false, memoryEnabled: true, aboutUser: '', vocative: '', birthDate: '', addressForm: 'formal',
});

export class Store {
  constructor(directory) {
    this.directory = directory;
    this.config = { ...defaults, wakeEnabled: Boolean(process.env.WAKE_PYTHON && process.env.WAKE_MODEL_PATH && existsSync(join(process.env.WAKE_MODEL_PATH, 'am', 'final.mdl'))) };
    this.events = [];
    this.memories = [];
    this.helpRequests = [];
    this.keyOverrides = { openai: null, openrouter: null, elevenlabs: null };
    this.secrets = {};
  }
  async init() {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const path = join(this.directory, 'sisi.sqlite');
    const file = await open(path, 'a', 0o600);
    await file.close();
    await chmod(path, 0o600);
    this.db = new DatabaseSync(path);
    try {
      this.db.exec(`PRAGMA journal_mode=DELETE; PRAGMA synchronous=EXTRA;
        PRAGMA fullfsync=ON; PRAGMA secure_delete=ON;
        CREATE TABLE IF NOT EXISTS device (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          state TEXT NOT NULL, openai TEXT, openrouter TEXT
        )`);
      if (!this.db.prepare('PRAGMA table_info(device)').all().some(column => column.name === 'elevenlabs')) {
        this.db.exec('ALTER TABLE device ADD COLUMN elevenlabs TEXT');
      }
      this.db.exec('CREATE TABLE IF NOT EXISTS voice_samples (id TEXT PRIMARY KEY, mp3 BLOB NOT NULL)');
      const row = this.db.prepare('SELECT state, openai, openrouter, elevenlabs FROM device WHERE id = 1').get();
      if (row) {
        this.loadState(JSON.parse(row.state));
        this.keyOverrides = { openai: row.openai, openrouter: row.openrouter, elevenlabs: row.elevenlabs };
      } else {
        // Older releases only wrote non-secret settings to this file.
        let legacy;
        try { legacy = JSON.parse(await readFile(join(this.directory, 'state.json'), 'utf8')); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
        if (legacy) {
          this.loadState(legacy);
          if (this.config.name === 'Eva') this.config.name = 'Sisi';
        }
        this.commit({});
      }
      this.calendar = new Calendar(this.db);
      this.medicines = new Medicines(this.db);
      this.notebook = new Notebook(this.db);
      this.history = new ConversationHistory(this.db, () => this.config);
      this.gallery = new Gallery(this.db);
      this.knowledge = new Knowledge(this.db, () => this.config);
      this.resolveKeys();
      return this;
    } catch (error) {
      this.db.close();
      throw error;
    }
  }
  loadState(saved) {
    this.config = validateConfig({ ...defaults, name: 'Sisi', voice: 'marin', ...saved.config });
    this.memories = (saved.memories ?? []).slice(-50);
    this.helpRequests = (saved.helpRequests ?? []).slice(-50);
  }
  resolveKeys() {
    // null inherits deployment settings. An explicitly forgotten key stays empty.
    this.secrets = {
      openai: this.keyOverrides.openai ?? process.env.OPENAI_API_KEY ?? '',
      elevenlabs: this.keyOverrides.elevenlabs ?? process.env.ELEVENLABS_API_KEY ?? '',
      openrouter: this.keyOverrides.openrouter ?? process.env.OPENROUTER_API_KEY ?? '',
    };
  }
  commit({ config = this.config, memories = this.memories, helpRequests = this.helpRequests, keys = this.keyOverrides }) {
    const state = JSON.stringify({ config, memories, helpRequests });
    this.db.prepare(`INSERT INTO device (id, state, openai, openrouter, elevenlabs) VALUES (1, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET state=excluded.state, openai=excluded.openai, openrouter=excluded.openrouter, elevenlabs=excluded.elevenlabs`)
      .run(state, keys.openai, keys.openrouter, keys.elevenlabs);
    Object.assign(this, { config, memories, helpRequests, keyOverrides: keys });
    this.resolveKeys();
  }
  close() { this.db.close(); }
  event(kind, message, extra = {}) {
    const event = { id: randomUUID(), at: new Date().toISOString(), kind, message, ...extra };
    this.events.push(event);
    if (this.events.length > 100) this.events.shift();
    return event;
  }
  publicConfig() {
    return { ...this.config, systemVolume: systemMixerEnabled(), hasOpenAIKey: Boolean(this.secrets.openai), hasOpenRouterKey: Boolean(this.secrets.openrouter), hasElevenLabsKey: Boolean(this.secrets.elevenlabs), persistentSettings: true };
  }
  async update(patch) {
    const { openaiKey, openrouterKey, elevenlabsKey, clearElevenLabsKey, clearKeys, ...fields } = patch;
    const config = validateConfig({ ...this.config, ...fields });
    const keys = { ...this.keyOverrides };
    if (typeof openaiKey === 'string' && openaiKey.trim()) keys.openai = openaiKey.trim();
    if (typeof openrouterKey === 'string' && openrouterKey.trim()) keys.openrouter = openrouterKey.trim();
    if (typeof elevenlabsKey === 'string' && elevenlabsKey.trim()) keys.elevenlabs = elevenlabsKey.trim();
    if (clearElevenLabsKey === true || clearKeys === true) keys.elevenlabs = '';
    if (clearKeys === true) { keys.openai = ''; keys.openrouter = ''; }
    const memoryChanged = this.config.memoryEnabled !== config.memoryEnabled;
    this.commit({ config, keys });
    if (memoryChanged) this.history.generation++;
    return this.publicConfig();
  }
}

export function validateConfig(c) {
  const allowed = Object.keys(defaults);
  const result = Object.fromEntries(allowed.map(key => [key, c[key]]));
  result.contacts=validateContacts(result.contacts);
  if(typeof result.helpText!=='string'||!result.helpText.trim()||result.helpText.length>200)throw Error('Zadejte krátkou zprávu pro volání o pomoc.');
  if(typeof result.setupComplete!=='boolean')throw Error('Neplatný stav nastavení.');
  if (!['demo', 'openai', 'openrouter'].includes(result.provider)) throw new Error('Neznámý poskytovatel.');
  if (typeof result.name !== 'string' || !result.name.trim() || result.name.length > 32) throw new Error('Jméno musí mít 1 až 32 znaků.');
  result.name = result.name.trim();
  for (const key of ['model', 'realtimeModel', 'voice']) {
    if (typeof result[key] !== 'string' || !/^[a-zA-Z0-9_./:-]{1,120}$/.test(result[key])) throw new Error(`Neplatná hodnota ${key}.`);
  }
  if (!Number.isFinite(result.volume) || result.volume < 0 || result.volume > 1) throw new Error('Hlasitost musí být mezi 0 a 1.');
  if (!Number.isInteger(result.idleSeconds) || result.idleSeconds < 20 || result.idleSeconds > 300) throw new Error('Nečinnost musí být 20 až 300 sekund.');
  if (!Number.isInteger(result.maxSessionMinutes) || result.maxSessionMinutes < 1 || result.maxSessionMinutes > 60) throw new Error('Délka relace musí být 1 až 60 minut.');
  if (typeof result.spokenDemo !== 'boolean') throw new Error('Neplatné nastavení ukázkového hlasu.');
  if (typeof result.photoDescriptionsEnabled !== 'boolean') throw new Error('Neplatná volba popisování fotek.');
  if (typeof result.wakeEnabled !== 'boolean') throw new Error('Neplatné nastavení detektoru.');
  if (typeof result.memoryEnabled !== 'boolean' || typeof result.aboutUser !== 'string' || result.aboutUser.length > 1600) throw new Error('Neplatné nastavení osobních údajů nebo paměti.');
  for (const [field,limit] of [['commonGuidance',6000],['emilPersonality',3000],['sisiPersonality',3000]]) {
    if (typeof result[field] !== 'string' || !result[field].trim() || result[field].length > limit) throw Error('Zkontrolujte délku pokynů a osobnosti.');
  }
  if (typeof result.autoFactsEnabled !== 'boolean' || typeof result.followupEnabled !== 'boolean') throw Error('Neplatná volba dlouhodobé paměti.');
  if (!['formal','informal'].includes(result.addressForm)) throw new Error('Vyberte tykání nebo vykání.');
  if (typeof result.vocative !== 'string' || result.vocative.length > 60 || (result.vocative && !/^[\p{L}\p{M}]+(?:[ ’'-][\p{L}\p{M}]+)*$/u.test(result.vocative))) throw new Error('Zadejte oslovení jménem.');
  if (typeof result.birthDate !== 'string' || (result.birthDate && (!/^\d{4}-\d{2}-\d{2}$/.test(result.birthDate) || !Number.isFinite(Date.parse(result.birthDate)) || new Date(result.birthDate).toISOString().slice(0,10) !== result.birthDate))) throw new Error('Zadejte platné datum narození.');
  return result;
}
