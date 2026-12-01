import { randomUUID } from 'node:crypto';

export const localDay = (now = Date.now()) => new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Prague',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
const normalize = text => text.normalize('NFKC').toLocaleLowerCase('cs').replace(/\s+/gu,' ').trim();
function date(value) {
  if (value === '') return value;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || new Date(value+'T12:00:00Z').toISOString().slice(0,10) !== value) throw Error('Datum musí mít tvar RRRR-MM-DD.');
  return value;
}
function short(value, max, label, empty = false) {
  if (typeof value !== 'string' || value.length > max || (!empty && !value.trim())) throw Error('Neplatné pole: '+label);
  return value.trim();
}

export class Knowledge {
  constructor(db, preferences) {
    this.db=db;this.preferences=preferences;
    db.exec(`CREATE TABLE IF NOT EXISTS learned_facts (topic TEXT PRIMARY KEY, state TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS followup_usage (id TEXT PRIMARY KEY, at INTEGER NOT NULL, topic TEXT NOT NULL);`);
  }
  list() { return this.db.prepare('SELECT state FROM learned_facts').all().map(row=>JSON.parse(row.state)).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)); }
  get(topic) { const row=this.db.prepare('SELECT state FROM learned_facts WHERE topic=?').get(topic);return row ? JSON.parse(row.state) : null; }
  write(fact) { this.db.prepare('INSERT INTO learned_facts(topic,state) VALUES(?,?) ON CONFLICT(topic) DO UPDATE SET state=excluded.state').run(fact.topic,JSON.stringify(fact));return fact; }
  learn(input, {userText='',source='',manual=false,now=Date.now()}={}) {
    const config=this.preferences();
    if (!manual && (!config.memoryEnabled || !config.autoFactsEnabled)) throw Error('Automatické ukládání důležitých faktů je vypnuté.');
    const topic=normalize(short(input.topic,100,'téma'));
    const text=short(input.text,600,'fakt');
    const quote=manual ? '' : short(input.quote,1000,'původní výrok');
    if (!manual && (!source || !normalize(userText).includes(normalize(quote)))) throw Error('Poznámku nelze doložit aktuálním výrokem uživatelky. Necituj vlastní odpověď ani starou historii.');
    const eventDate=date(input.eventDate),followupOn=date(input.followupOn),question=short(input.question,300,'navazující otázka',true);
    if (!['active','resolved','avoid'].includes(input.state)) throw Error('Neplatný stav tématu.');
    if (!!followupOn !== !!question) throw Error('Navazující otázka potřebuje datum i znění, jinak ponech obojí prázdné.');
    if (followupOn && eventDate && followupOn < eventDate) throw Error('Na výsledek události se nelze ptát před jejím datem.');
    const old=this.get(topic);
    if (manual && input.version !== undefined && input.version !== (old?.version ?? 0)) throw Error('Poznámka se mezitím změnila. Načtěte ji znovu.');
    if (!old && this.list().length >= 300) throw Error('Paměť faktů je plná. Upravte existující téma ve správě.');
    // Ordinary restatements do not re-arm the same follow-up question.
    const newFollowup = old && (old.eventDate !== eventDate || old.followupOn !== followupOn);
    const fact={topic,text,quote,eventDate,followupOn,question,state:input.state,source:manual?'rodina':source,
      learnedAt:old?.learnedAt || new Date(now).toISOString(),updatedAt:new Date(now).toISOString(),
      askedAt:newFollowup ? null : old?.askedAt || null,version:(old?.version || 0)+1};
    return this.write(fact);
  }
  search(query) {
    if (!this.preferences().memoryEnabled) return [];
    const terms=normalize(short(query,240,'dotaz',true)).split(/\s+/).filter(Boolean);
    return this.list().filter(f=>terms.every(term=>normalize(f.topic+' '+f.text).includes(term))).slice(0,30);
  }
  candidate(now=Date.now()) {
    const config=this.preferences();
    if (!config.memoryEnabled || !config.followupEnabled) return null;
    const last=this.db.prepare('SELECT max(at) AS at FROM followup_usage').get().at;
    if (last && now-last<24*60*60*1000) return null;
    const today=localDay(now), oldest=localDay(now-14*24*60*60*1000);
    return this.list().filter(f=>f.state==='active' && f.question && f.followupOn && f.followupOn<=today && f.followupOn>=oldest && !f.askedAt)
      .sort((a,b)=>a.followupOn.localeCompare(b.followupOn))[0] || null;
  }
  context(now=Date.now()) {
    if (!this.preferences().memoryEnabled) return null;
    const all=this.list(), candidate=this.candidate(now);
    const facts=all.slice(0,40);
    if (candidate && !facts.some(f=>f.topic===candidate.topic)) facts.push(candidate);
    return {automatic:this.preferences().autoFactsEnabled,followupEnabled:this.preferences().followupEnabled,
      facts:facts.map(({topic,text,eventDate,state,updatedAt})=>({topic,text,eventDate,state,updatedAt})),
      followup:candidate ? {topic:candidate.topic,text:candidate.text,eventDate:candidate.eventDate,question:candidate.question} : null};
  }
  claim(topic, now=Date.now()) {
    const fact=this.candidate(now);
    if (!fact || fact.topic!==topic) return {ok:false,message:'Teď žádnou další navazující otázku nepokládej.'};
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.write({...fact,askedAt:new Date(now).toISOString(),version:fact.version+1});
      this.db.prepare('INSERT INTO followup_usage(id,at,topic) VALUES(?,?,?)').run(randomUUID(),now,topic);
      this.db.exec('COMMIT');
    } catch(error) {this.db.exec('ROLLBACK');throw error;}
    return {ok:true,topic,text:fact.text,eventDate:fact.eventDate,question:fact.question,message:'Můžeš nyní položit jednu krátkou otázku, pokud se to hodí do probíhajícího rozhovoru. Nedomýšlej výsledek události.'};
  }
  forget(topic) { return {ok:true,forgotten:this.db.prepare('DELETE FROM learned_facts WHERE topic=?').run(topic).changes>0}; }
}
