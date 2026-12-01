import { randomUUID } from 'node:crypto';
import { birthdayToday, birthdayWishes, chooseGreeting } from './greetings.mjs';

function words(text) {
  return text.toLocaleLowerCase('cs').normalize('NFD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu) || [];
}
export class ConversationHistory {
  constructor(db, preferences = () => ({})) {
    this.preferences = preferences;
    this.db = db;
    this.generation = 0;
    db.exec(`CREATE TABLE IF NOT EXISTS birthday_wishes (day TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS conversation_turns (
      seq INTEGER PRIMARY KEY, session TEXT NOT NULL, event TEXT NOT NULL, role TEXT NOT NULL,
      speaker TEXT NOT NULL, text TEXT NOT NULL, search_text TEXT NOT NULL, at TEXT NOT NULL,
      UNIQUE (session, event, role));
      CREATE INDEX IF NOT EXISTS turns_session ON conversation_turns(session, seq);
      CREATE TABLE IF NOT EXISTS interactions (
        seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, kind TEXT NOT NULL, speaker TEXT NOT NULL,
        event TEXT NOT NULL, greeting TEXT, UNIQUE(kind,event));
      CREATE INDEX IF NOT EXISTS interactions_by_kind_time ON interactions(kind,at)`);
  }
  record(kind, speaker, event = randomUUID(), at = Date.now(), greeting = null) {
    this.db.prepare('INSERT OR IGNORE INTO interactions(at,kind,speaker,event,greeting) VALUES(?,?,?,?,?)')
      .run(at, kind, speaker, event, greeting);
  }
  nextGreeting(speaker, now = Date.now()) {
    const { last } = this.db.prepare(`SELECT max(at) AS last FROM interactions
      WHERE kind IN ('Oslovení','Začátek rozhovoru','Hlasový vstup','Psaný dotaz')`).get();
    // Older installations have transcripts but no separate interaction log.
    const legacy = this.db.prepare("SELECT at FROM conversation_turns WHERE role='user' ORDER BY seq DESC LIMIT 1").get();
    const lastContact = Math.max(last ?? 0, Date.parse(legacy?.at) || 0) || null;
    const previous = this.db.prepare('SELECT greeting FROM interactions WHERE speaker=? AND greeting IS NOT NULL ORDER BY seq DESC LIMIT 1').get(speaker);
    return chooseGreeting(speaker, previous?.greeting, lastContact, now, this.preferences());
  }
  birthdayGreeting(speaker, now = Date.now()) {
    const day = birthdayToday(this.preferences().birthDate, now);
    if (!day || !birthdayWishes[speaker] || this.db.prepare('SELECT 1 FROM birthday_wishes WHERE day=?').get(day)) return null;
    return {...birthdayWishes[speaker], day};
  }
  birthdayPlayed(day) {
    this.db.prepare('INSERT OR IGNORE INTO birthday_wishes(day) VALUES (?)').run(day);
  }
  wake(speaker, useGreeting, now = Date.now()) {
    const greeting = useGreeting ? this.nextGreeting(speaker, now) : null;
    this.record('Oslovení', speaker, randomUUID(), now, greeting?.id);
    return greeting;
  }
  recentInteractions() {
    return this.db.prepare('SELECT at,kind,speaker FROM interactions ORDER BY seq DESC LIMIT 30').all();
  }
  add(session, event, role, speaker, text) {
    if (!['user', 'assistant'].includes(role) || typeof event !== 'string' || !event || event.length > 160 ||
        typeof text !== 'string' || !text.trim()) throw new Error('Neplatný záznam rozhovoru.');
    text = text.trim().slice(0, 8000);
    this.db.prepare('INSERT OR IGNORE INTO conversation_turns(session,event,role,speaker,text,search_text,at) VALUES(?,?,?,?,?,?,?)')
      .run(session, event, role, role === 'user' ? 'uživatelka' : speaker, text, words(text).join(' '), new Date().toISOString());
  }
  addPair(session, event, name, question, answer) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.add(session, event, 'user', '', question);
      this.add(session, event, 'assistant', name, answer);
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  recent(exclude = '') {
    const sessions = this.db.prepare('SELECT session FROM conversation_turns WHERE session != ? GROUP BY session ORDER BY max(seq) DESC LIMIT 4').all(exclude);
    const turns = this.db.prepare('SELECT at,role,speaker,substr(text,1,520) AS text FROM conversation_turns WHERE session=? ORDER BY seq DESC LIMIT 6');
    return sessions.reverse().map(({session}) => turns.all(session).reverse());
  }
  search(query) {
    const terms = [...new Set(words(query))].filter(word => word.length >= 2).slice(0, 6);
    if (!terms.length) return this.recent().flat().slice(-8);
    const matches = terms.map(() => '(instr(search_text, ?) > 0)').join(' + ');
    return this.db.prepare(`SELECT at,role,speaker,substr(text,1,800) AS text FROM conversation_turns WHERE (${matches}) > 0 ORDER BY (${matches}) DESC, seq DESC LIMIT 8`).all(...terms, ...terms);
  }
  clear() { this.db.exec('BEGIN; DELETE FROM conversation_turns; DELETE FROM interactions; COMMIT'); this.generation++; }
}
