import { randomBytes, randomUUID, createHash } from 'node:crypto';

const hourFormat = new Intl.DateTimeFormat('en-GB', {timeZone:'Europe/Prague', hour:'2-digit', hourCycle:'h23'});
const hourAt = time => Number(hourFormat.format(time));
export const daytime = time => hourAt(time) >= 8 && hourAt(time) < 20;
export function nextMorning(time) {
  let t = (Math.floor(time / 3600000) + 1) * 3600000;
  while (hourAt(t) !== 8) t += 3600000;
  return t;
}
const noChannel = {ok:false,status:'not_delivered',channel:null,message:'Telegram není spárovaný. Vzkaz nebyl odeslán.'};
const unknown = {ok:false,status:'unknown',channel:'telegram',message:'Odeslání není potvrzené. Nevím, zda zpráva dorazila na Telegram.'};
export class FamilyTelegram {
  constructor(store, fetcher, onPhoto = () => {}) {
    this.onPhoto = onPhoto;
    this.db = store.db; this.gallery = store.gallery; this.fetcher = fetcher;
    this.db.exec(`CREATE TABLE IF NOT EXISTS telegram_device (singleton INTEGER PRIMARY KEY CHECK(singleton=1), token TEXT NOT NULL DEFAULT '', bot TEXT NOT NULL DEFAULT '', chat TEXT NOT NULL DEFAULT '', cursor INTEGER NOT NULL DEFAULT 0);
      INSERT OR IGNORE INTO telegram_device(singleton) VALUES(1);
      CREATE TABLE IF NOT EXISTS family_inbox (id TEXT PRIMARY KEY, body TEXT NOT NULL, posted INTEGER NOT NULL, due INTEGER NOT NULL, lease TEXT, until_ms INTEGER DEFAULT 0, presented TEXT);
      CREATE INDEX IF NOT EXISTS inbox_due ON family_inbox(presented,due);
      CREATE TABLE IF NOT EXISTS telegram_sends (id TEXT PRIMARY KEY, result TEXT NOT NULL);`);
    if (!this.db.prepare('PRAGMA table_info(telegram_device)').all().some(c=>c.name==='last_update')) {
      this.db.exec('ALTER TABLE telegram_device ADD COLUMN last_update INTEGER NOT NULL DEFAULT 0');
    }
    this.db.exec('UPDATE family_inbox SET lease=NULL,until_ms=0 WHERE presented IS NULL AND lease IS NOT NULL');
    this.identity = this.db.prepare('SELECT * FROM telegram_device').get();
    this.state = ''; this.pair = null; this.controller = null;
  }
  info() { return {configured:!!this.identity.token, bot:this.identity.bot, linked:!!this.identity.chat, status:this.state,
    pending:this.db.prepare('SELECT count(*) AS n FROM family_inbox WHERE presented IS NULL').get().n}; }
  async api(token, method, params, signal, timeout = 12000) {
    try {
      const timeoutSignal = AbortSignal.timeout(timeout);
      const r = await this.fetcher('https://api.telegram.org/bot'+token+'/'+method, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(params),redirect:'error',signal:signal ? AbortSignal.any([signal,timeoutSignal]) : timeoutSignal});
      const d = await r.json();
      if (r.ok && d.ok === true) return d.result;
      const err = new Error('Telegram odmítl požadavek (' + (d.error_code || r.status) + ').');
      err.rejected = d.ok === false; err.delay = Math.min(600,Number(d.parameters?.retry_after) || 0); throw err;
    } catch (e) {
      if (e.rejected) throw e;
      throw new Error('Telegram momentálně neodpovídá.');
    }
  }
  async configure(value) {
    const token = typeof value === 'string' ? value.trim() : '';
    if (!/^\d{5,20}:[a-zA-Z0-9_-]{25,100}$/.test(token)) throw new Error('Vložte celý token nového bota od BotFather.');
    const bot = await this.api(token,'getMe',{});
    if (!bot?.is_bot || !/^[a-z0-9_]+$/i.test(bot.username)) throw new Error('Nepodařilo se ověřit bota.');
    await this.stop();
    const same = this.identity.token === token;
    this.db.prepare('UPDATE telegram_device SET token=?,bot=?,chat=?,cursor=? WHERE singleton=1').run(token,bot.username,same ? this.identity.chat : '',same ? this.identity.cursor : 0);
    this.identity = this.db.prepare('SELECT * FROM telegram_device').get();
    this.pair = null; this.start(); return this.info();
  }
  pairing() {
    if (!this.identity.token || this.identity.chat) throw new Error('Nejprve nastavte bota bez spárovaného účtu.');
    this.pair = {code:randomBytes(16).toString('hex'),expires:Date.now()+600000};
    return {url:'https://t.me/'+this.identity.bot+'?start='+this.pair.code,expires:this.pair.expires};
  }
  async disconnect() {
    await this.stop();
    this.db.exec("UPDATE telegram_device SET token='',bot='',chat='',cursor=0");
    this.identity = this.db.prepare('SELECT * FROM telegram_device').get(); this.state=''; this.pair=null;
    return this.info();
  }
  start() {
    if (!this.identity.token || this.controller) return;
    const ctl = new AbortController(); this.controller = ctl;
    this.worker = this.poll(ctl.signal).catch(() => { this.state='Spojení se zastavilo.'; });
  }
  async stop() { this.controller?.abort(); await this.worker; this.controller=null; this.worker=null; }
  async poll(signal) {
    while (!signal.aborted) {
      let wait = 4000;
      try {
        // Telegram can pick a new random update ID after a week without updates.
        if (this.identity.cursor && Date.now()-this.identity.last_update>=6*86400000) {
          this.db.exec('UPDATE telegram_device SET cursor=0'); this.identity.cursor=0;
        }
        const updates = await this.api(this.identity.token,'getUpdates',{offset:this.identity.cursor,timeout:25,allowed_updates:['message'],limit:30},signal,36000);
        if (!Array.isArray(updates)) throw new Error('Neplatná odpověď Telegramu.');
        this.state='Připojeno';
        for (const update of updates) {
          if (signal.aborted) return;
          if (!Number.isSafeInteger(update.update_id) || update.update_id < this.identity.cursor) continue;
          await this.ingest(update,signal);
          if (signal.aborted) return;
          const cursor=update.update_id+1;
          this.identity.last_update=Date.now();
          this.db.prepare('UPDATE telegram_device SET cursor=?,last_update=?').run(cursor,this.identity.last_update); this.identity.cursor=cursor;
        }
        wait=100;
      } catch(e) { this.state=e.message; wait=Math.max(wait,(e.delay || 0)*1000); }
      if (!signal.aborted) await new Promise(resolve => {
        const done=()=>{clearTimeout(timer);signal.removeEventListener('abort',done);resolve();};
        const timer=setTimeout(done,wait); signal.addEventListener('abort',done,{once:true});
      });
    }
  }
  async ingest(u,signal) {
    const m = u.message;
    if (!m || m.chat?.type !== 'private' || m.from?.is_bot !== false || !Number.isSafeInteger(m.chat.id) || m.chat.id <= 0 || m.chat.id !== m.from.id) return;
    const chat=String(m.chat.id), text=(m.text || '').trim();
    if (!this.identity.chat) {
      if (!this.pair || this.pair.expires <= Date.now() || text !== '/start '+this.pair.code) return;
      this.db.prepare('UPDATE telegram_device SET chat=?').run(chat); this.identity.chat=chat; this.pair=null; return;
    }
    if (chat !== this.identity.chat) return;
    const key=this.identity.bot+':'+chat+':'+m.message_id;
    if (Array.isArray(m.photo) && m.photo.length) {
      const photo=m.photo.filter(p=>Number.isFinite(p.width) && p.width<=2400 && p.height<=2400 && (!p.file_size || p.file_size<=4000000)).sort((a,b)=>b.width*b.height-a.width*a.height)[0];
      if (!photo) return;
      const hex=createHash('sha256').update(key).digest('hex');
      const id=[hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20,32)].join('-');
      if (this.gallery.image(id)) return;
      let file;
      try { file=await this.api(this.identity.token,'getFile',{file_id:photo.file_id},signal); }
      catch(e) { if(e.rejected && e.message.includes('(400)')) return; throw e; }
      if (!/^photos\/[a-zA-Z0-9_.-]+$/.test(file?.file_path || '') || file.file_size>4000000) return;
      let r;
      try { r=await this.fetcher('https://api.telegram.org/file/bot'+this.identity.token+'/'+file.file_path,{redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])}); }
      catch { throw new Error('Fotku se nepodařilo stáhnout.'); }
      if (r.status===404 || r.status===400) return;
      if (!r.ok) throw new Error('Fotku se nepodařilo stáhnout.');
      if (Number(r.headers.get('content-length'))>4000000) { await r.body.cancel(); return; }
      const chunks=[]; let size=0;
      for await (const chunk of r.body) { if ((size+=chunk.length)>4000000) return;chunks.push(chunk); }
      if (signal.aborted) return;
      try { this.gallery.add(id,(m.caption || '').slice(0,180),Buffer.concat(chunks),{display:false}); }
      catch(e) { if (e.message.startsWith('Vyberte platnou fotku')) return; throw e; }
      this.onPhoto(id);
      return;
    }
    const morning=/^\/rano(?:\s|$)/i.test(text);
    if (!text || (text.startsWith('/') && !morning)) return;
    const body=morning ? text.slice(5).trim() : text;
    if (!body) return;
    const posted=Number.isFinite(m.date) ? m.date*1000 : Date.now();
    const due=morning || !daytime(posted) ? nextMorning(posted) : posted;
    this.db.prepare('INSERT OR IGNORE INTO family_inbox(id,body,posted,due) VALUES(?,?,?,?)').run(key,body.slice(0,4096),posted,due);
  }
  claim(now=Date.now()) {
    if (!daytime(now)) return null;
    const m=this.db.prepare('SELECT id,body,posted FROM family_inbox WHERE presented IS NULL AND due<=? AND until_ms<=? ORDER BY due,posted,rowid LIMIT 1').get(now,now);
    if (!m) return null;
    const lease=randomUUID(); this.db.prepare('UPDATE family_inbox SET lease=?,until_ms=? WHERE id=?').run(lease,now+600000,m.id);
    return {...m,lease};
  }
  complete(id,lease,mode) {
    if (!['spoken','screen'].includes(mode)) throw new Error('Neplatný stav vzkazu.');
    return this.db.prepare('UPDATE family_inbox SET presented=? WHERE id=? AND lease=? AND presented IS NULL').run(mode,id,lease).changes===1;
  }
  last() { return this.db.prepare('SELECT body,posted FROM family_inbox WHERE presented IS NOT NULL ORDER BY posted DESC LIMIT 1').get() || null; }
  async send(body,id) {
    const {token,chat}=this.identity;
    if (!token || !chat) return noChannel;
    const previous=this.db.prepare('SELECT result FROM telegram_sends WHERE id=?').get(id);
    if (previous) return JSON.parse(previous.result);
    this.db.prepare('INSERT INTO telegram_sends(id,result) VALUES(?,?)').run(id,JSON.stringify(unknown));
    let result;
    try {
      const sent=await this.api(token,'sendMessage',{chat_id:chat,text:body});
      result=Number.isSafeInteger(sent?.message_id) && String(sent?.chat?.id)===chat ? {ok:true,status:'accepted',channel:'telegram',message:'Telegram vzkaz pro rodinu přijal. Zda ho četl, nevím.'} : unknown;
    } catch(e) { result=e.rejected ? {ok:false,status:'not_delivered',channel:'telegram',message:'Telegram zprávu odmítl. Vzkaz nebyl odeslán.'} : unknown; }
    this.db.prepare('UPDATE telegram_sends SET result=? WHERE id=?').run(JSON.stringify(result),id);
    return result;
  }
}
