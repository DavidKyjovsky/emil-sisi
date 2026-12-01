import { randomUUID } from 'node:crypto';

const minute = 60000;
const day = 1440 * minute;
const zone = 'Europe/Prague';
const prague = new Intl.DateTimeFormat('sv-SE', {
  timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});
const datePattern = /^(?:19|20)\d\d-\d\d-\d\d$/;
const clockPattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const iso = time => new Date(time).toISOString().slice(0, 10);
export const calendarToday = (now = Date.now()) => prague.format(now).slice(0, 10);
export const addDays = (date, count) => iso(Date.parse(date) + count * day);

function validDate(date) {
  return typeof date === 'string' && datePattern.test(date) && Number.isFinite(Date.parse(date)) && iso(Date.parse(date)) === date;
}

function localTimestamp(date, time) {
  const civil = date + ' ' + time;
  const utc = Date.parse(date + 'T' + time + 'Z');
  // Prague has two possible offsets. On the autumn transition use the first occurrence.
  for (const offset of [120, 60]) {
    const candidate = utc - offset * minute;
    if (prague.format(candidate) === civil) return candidate;
  }
  throw Error('Tento místní čas v Praze neexistuje. Zvolte jiný čas.');
}

function reminderTime(item, date) {
  const {remindAt, kind, time, repeat} = item;
  if (remindAt === 'none') return null;
  if (remindAt === 'auto') {
    if (kind === 'reminder') return localTimestamp(date, time);
    return time ? localTimestamp(date, time) - 30 * minute : localTimestamp(date, '09:00');
  }
  if (repeat === 'yearly') return localTimestamp(date, remindAt);
  return localTimestamp(remindAt.slice(0, 10), remindAt.slice(11));
}

function expiresAt(item, date) {
  if (item.kind === 'reminder') return localTimestamp(date, item.time) + 2 * 60 * minute;
  return item.time ? localTimestamp(date, item.time) : localTimestamp(addDays(date, 1), '00:00');
}

function sameTime(a, b) {
  return a?.date === b.date && a?.time === b.time;
}

function field(value, max, required = false) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw Error('Zkontrolujte název a místo.');
  return value.trim().replace(/\s+/gu, ' ');
}

function occurrences(item, from, to) {
  if (item.repeat === 'once') return item.date >= from && item.date <= to ? [item.date] : [];
  const dates = [];
  for (let year = Number(from.slice(0, 4)); year <= Number(to.slice(0, 4)); year++) {
    const date = year + item.date.slice(4);
    if (year >= Number(item.date.slice(0, 4)) && validDate(date) && date >= from && date <= to) dates.push(date);
  }
  return dates;
}

export class Calendar {
  constructor(db) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS calendar_entries (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, location TEXT NOT NULL, date TEXT NOT NULL,
      time TEXT NOT NULL, kind TEXT NOT NULL, repeat TEXT NOT NULL, remindAt TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1, cancelled INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS calendar_notifications (
      id TEXT NOT NULL, date TEXT NOT NULL, revision INTEGER NOT NULL,
      shown INTEGER NOT NULL DEFAULT 0, snoozed INTEGER, PRIMARY KEY (id,date,revision)
    );`);
    if (!db.prepare('PRAGMA table_info(calendar_notifications)').all().some(c=>c.name==='confirmed')) {
      db.exec('ALTER TABLE calendar_notifications ADD COLUMN confirmed INTEGER NOT NULL DEFAULT 0; UPDATE calendar_notifications SET confirmed=shown');
    }

  }

  items() {
    return this.db.prepare('SELECT * FROM calendar_entries WHERE cancelled=0').all();
  }

  save({id, title, location, date, time, kind, repeat, remindAt}, now = Date.now()) {
    if (id !== '' && typeof id !== 'string') throw Error('Neplatný identifikátor kalendáře.');
    const current = id && this.items().find(item => item.id === id);
    if (id && !current) throw Error('Položka v kalendáři už není.');
    if (repeat === 'yearly' && current?.repeat === 'yearly' && typeof date === 'string' && datePattern.test(date)) {
      // Keep the original year of a seeded family date when moving its anniversary.
      date = current.date.slice(0, 4) + date.slice(4);
    }
    if (!['event','reminder'].includes(kind) || !['once','yearly'].includes(repeat) ||
        !validDate(date) ||
        !(typeof time === 'string' && (clockPattern.test(time) || (kind === 'event' && time === ''))) ||
        (kind === 'reminder' && repeat !== 'once')) throw Error('Zkontrolujte datum, čas a opakování.');
    if (typeof remindAt !== 'string' || (!['auto','none'].includes(remindAt) &&
        (repeat === 'yearly' ? !clockPattern.test(remindAt) :
          !validDate(remindAt.slice(0,10)) || remindAt[10] !== 'T' || !clockPattern.test(remindAt.slice(11))))) {
      throw Error('Zkontrolujte čas upozornění.');
    }
    if (kind === 'reminder' && remindAt !== 'auto') throw Error('Samostatná připomínka používá čas samotné připomínky.');
    const entry = {id: id || randomUUID(), title: field(title, 120, true), location: field(location, 160), date, time, kind, repeat, remindAt};
    const today = calendarToday(now);
    const occurrence = repeat === 'once' ? date : occurrences(entry, today, addDays(today, 1462))[0];
    if (!occurrence) throw Error('Datum opakování je příliš vzdálené.');
    const due = reminderTime(entry, occurrence);
    if (due !== null && due >= expiresAt(entry, occurrence)) throw Error('Upozornění musí být před koncem události.');
    if (time) localTimestamp(occurrence, time);
    if (kind === 'reminder' && !sameTime(current, entry) && due <= now) throw Error('Zvolte čas připomínky v budoucnosti.');
    const sameSchedule = current && ['date','time','kind','repeat','remindAt'].every(key => current[key] === entry[key]);
    this.db.prepare(`INSERT INTO calendar_entries (id,title,location,date,time,kind,repeat,remindAt)
      VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      title=excluded.title, location=excluded.location, date=excluded.date, time=excluded.time,
      kind=excluded.kind, repeat=excluded.repeat, remindAt=excluded.remindAt, revision=revision+?`)
      .run(entry.id, entry.title, entry.location, entry.date, entry.time, entry.kind, entry.repeat, entry.remindAt, sameSchedule ? 0 : 1);
    return {entry, occurrence, reminder: due === null ? null : prague.format(due)};
  }

  cancel(id) {
    if (typeof id !== 'string' || !this.db.prepare('UPDATE calendar_entries SET cancelled=1 WHERE id=? AND cancelled=0').run(id).changes) {
      throw Error('Položka v kalendáři už není.');
    }
  }

  agenda({from = '', to = ''} = {}, now = Date.now()) {
    const today = calendarToday(now);
    from ||= today;
    if (!validDate(from)) throw Error('Neplatný začátek období.');
    to ||= addDays(from, 365);
    if (!validDate(to) || to < from || to > addDays(from, 366)) throw Error('Zvolte období nejvýše jednoho roku.');
    const dayView = new Map(this.db.prepare(`SELECT n.* FROM calendar_notifications n JOIN calendar_entries e
      ON n.id=e.id AND n.revision=e.revision WHERE n.date BETWEEN ? AND ?`).all(from, to)
      .map(item => [item.id + item.date, item]));
    const entries = this.items().flatMap(({revision, cancelled, ...item}) =>
      occurrences(item, from, to).map(date => {
        // A recurring meeting can fall inside the skipped spring hour. Keep it visible.
        let missed = false;
        try {
          missed = reminderTime(item, date) !== null && now >= expiresAt(item, date) && !dayView.get(item.id + date)?.shown;
        } catch { /* Keep the event on the calendar so its time can be corrected. */ }
        return {...item, startsOn: date, missed};
      }));
    entries.sort((a,b) => (a.startsOn + a.time).localeCompare(b.startsOn + b.time) || a.title.localeCompare(b.title,'cs'));
    return {today, tomorrow:addDays(today, 1), time:prague.format(now).slice(11), from, to, entries, pending:this.pending(now)};
  }

  due(now = Date.now()) {
    const today = calendarToday(now);
    const tomorrow = addDays(today, 1);
    const recent = this.items().flatMap(item => occurrences(item, addDays(today, -1), item.repeat === 'yearly' ? tomorrow : '2099-12-31')
      .map(date => {
        try {
          const notification = this.db.prepare('SELECT shown,snoozed FROM calendar_notifications WHERE id=? AND date=? AND revision=?')
            .get(item.id,date,item.revision);
          const due = notification?.snoozed ?? reminderTime(item, date);
          return due !== null && !notification?.shown && now >= due && now < expiresAt(item,date)
            ? {id:item.id,date,revision:item.revision,title:item.title,location:item.location,kind:item.kind,time:item.time,due} : null;
        } catch { return null; }
      }).filter(Boolean));
    return recent.sort((a,b) => a.due - b.due)[0] || null;
  }

  pending(now=Date.now()) {
    const rows=this.db.prepare(`SELECT e.*,n.date occurrence FROM calendar_notifications n JOIN calendar_entries e ON n.id=e.id AND n.revision=e.revision WHERE e.cancelled=0 AND n.confirmed=0 AND (n.shown=1 OR n.snoozed<=?)`).all(now);
    const result=rows.map(({occurrence,...e})=>({...e,date:occurrence}));
    const due=this.due(now);
    if(due&&!result.some(n=>n.id===due.id&&n.date===due.date&&n.revision===due.revision))result.push(due);
    return result.map(n=>({id:n.id,date:n.date,revision:n.revision,title:n.title,time:n.time,location:n.location,kind:n.kind}));
  }

  acknowledge({id,date,revision}, action, now = Date.now()) {
    const item = this.db.prepare('SELECT * FROM calendar_entries WHERE id=? AND revision=? AND cancelled=0').get(id,revision);
    if (!item || !occurrences(item,date,date).length) throw Error('Položka se mezitím změnila.');
    const snoozed = action === 'snooze' ? now + 10 * minute : null;
    if (snoozed !== null && snoozed >= expiresAt(item,date)) throw Error('Za deset minut už tato připomínka nebude aktuální.');
    this.db.prepare(`INSERT INTO calendar_notifications (id,date,revision,shown,snoozed,confirmed)
      VALUES (?,?,?,?,?,?) ON CONFLICT(id,date,revision) DO UPDATE SET shown=excluded.shown, snoozed=excluded.snoozed,confirmed=MAX(confirmed,excluded.confirmed)`)
      .run(id,date,revision,snoozed === null ? 1 : 0,snoozed,action==='dismiss'?1:0);
  }
}
