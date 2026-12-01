import {defaultContacts} from '../public/contacts.js';
function normalizePhone(value, label) {
  if (typeof value !== 'string' || value.length > 30 || !/^[+\d\s()-]+$/u.test(value)) {
    throw Error('Zadejte celé telefonní číslo pro kontakt ' + label + ' včetně předvolby.');
  }
  let number = value.replace(/[\s()-]/gu,'').replace(/^00/,'+');
  if (/^\d{9}$/.test(number)) number = '+420' + number;
  if (!/^\+[1-9]\d{8,14}$/.test(number) || (/^\+420/.test(number) && !/^\+420[2-9]\d{8}$/.test(number))) {
    throw Error('Zadejte celé číslo pro kontakt ' + label + ', například +420 a devět číslic.');
  }
  return number;
}

export class PhoneSettings {
  constructor(db, config=()=>({})) {
    this.config=config;
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS phone_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1), line TEXT NOT NULL, password TEXT NOT NULL, david TEXT NOT NULL, honza TEXT NOT NULL DEFAULT ''
    )`);
    if (!db.prepare('PRAGMA table_info(phone_settings)').all().some(column => column.name === 'honza')) {
      db.exec("ALTER TABLE phone_settings ADD COLUMN honza TEXT NOT NULL DEFAULT ''");
    }
    if (!db.prepare('PRAGMA table_info(phone_settings)').all().some(column => column.name === 'third')) {
      db.exec("ALTER TABLE phone_settings ADD COLUMN third TEXT NOT NULL DEFAULT ''");
    }
  }

  contacts() { return this.config().contacts || defaultContacts; }

  credentials() {
    return this.db.prepare('SELECT line,password,david,honza,third FROM phone_settings WHERE id=1').get();
  }

  status() {
    const saved = this.credentials();
    return {configured:!!saved, line:saved?.line || '', david:saved?.david || '', honza:saved?.honza || '', third:saved?.third || ''};
  }

  save({line, password, david, honza, third}) {
    if (typeof line !== 'string' || !/^\d{6}$/.test(line.trim())) {
      throw Error('Zadejte šestimístné číslo linky Odorik.');
    }
    line = line.trim();
    const previous = this.credentials();
    david = normalizePhone(david,'Rodina');
    honza = honza === undefined ? (previous?.honza || '') :
      typeof honza === 'string' && !honza.trim() ? '' : normalizePhone(honza,'Druhý kontakt');
    third = third === undefined ? (previous?.third || '') :
      typeof third === 'string' && !third.trim() ? '' : normalizePhone(third,'další kontakt');
    const numbers=[david,honza,third].filter(Boolean);
    if (new Set(numbers).size!==numbers.length) throw Error('Každý kontakt musí mít jiné telefonní číslo.');
    if (password === '' && previous?.line === line) password = previous.password;
    if (typeof password !== 'string' || !/^[A-Za-z0-9!#$%&()*+.\/:=?@^_~,-]{1,128}$/.test(password)) {
      throw Error('Zadejte SIP heslo uvedené v nastavení linky Odorik.');
    }
    this.db.prepare(`INSERT INTO phone_settings (id,line,password,david,honza,third) VALUES (1,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET line=excluded.line, password=excluded.password, david=excluded.david, honza=excluded.honza, third=excluded.third`).run(line,password,david,honza,third);
    return this.status();
  }
}
