import {randomUUID} from 'node:crypto';
import {calendarToday,addDays} from './calendar.mjs';
const civil=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Prague',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
const clean=(value,max)=>{if(typeof value!=='string'||!value.trim()||value.length>max)throw Error('Vyplňte název, dávku a časy.');return value.trim();};
export class Medicines {
 constructor(db){
  this.db=db;
  db.exec(`CREATE TABLE IF NOT EXISTS medicines (id TEXT PRIMARY KEY,name TEXT NOT NULL,dose TEXT NOT NULL,times TEXT NOT NULL,enabled INTEGER NOT NULL,start TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS medicine_doses (id TEXT PRIMARY KEY,medicine TEXT NOT NULL,date TEXT NOT NULL,time TEXT NOT NULL,name TEXT NOT NULL,dose TEXT NOT NULL,shown INTEGER NOT NULL DEFAULT 0,confirmed INTEGER,source TEXT, UNIQUE(medicine,date,time));`);
 }
 settings(){return this.db.prepare('SELECT * FROM medicines ORDER BY name').all().map(m=>({...m,times:JSON.parse(m.times),enabled:!!m.enabled}));}
 sync(now=Date.now()){
  const today=calendarToday(now);
  const insert=this.db.prepare('INSERT OR IGNORE INTO medicine_doses(id,medicine,date,time,name,dose) VALUES(?,?,?,?,?,?)');
  // Materialize today's doses only. Never invent confirmations or replay a past day after a shutdown.
  for(const m of this.settings().filter(m=>m.enabled&&m.start.slice(0,10)<=today))for(const time of m.times){
   if(today+' '+time<m.start)continue;
   insert.run(randomUUID(),m.id,today,time,m.name,m.dose);
  }
 }
 save({id='',name,dose,times,enabled=true},now=Date.now()){
  name=clean(name,100);dose=clean(dose,160);
  if(typeof id!=='string'||typeof enabled!=='boolean'||!Array.isArray(times)||!times.length||times.length>12||times.some(t=>typeof t!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)))throw Error('Zadejte platné časy, například 08:00 a 20:00.');
  const previous=id&&this.settings().find(m=>m.id===id);if(id&&!previous)throw Error('Lék už není v rozvrhu.');
  this.sync(now);id ||= randomUUID();times=[...new Set(times)].sort();
  const stamp=civil.format(now);
  this.db.exec('BEGIN IMMEDIATE');
  try{
   this.db.prepare(`INSERT INTO medicines VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,dose=excluded.dose,times=excluded.times,enabled=excluded.enabled,start=excluded.start`).run(id,name,dose,JSON.stringify(times),Number(enabled),stamp);
   // Edits only replace future, unconfirmed occurrences; earlier records retain their original label and dose.
   this.db.prepare('DELETE FROM medicine_doses WHERE medicine=? AND confirmed IS NULL AND date||\' \'||time>?').run(id,stamp);
   this.db.exec('COMMIT');
  }catch(e){this.db.exec('ROLLBACK');throw e;}
  this.sync(now);return {ok:true,id};
 }
 view(now=Date.now(),history=false){
  this.sync(now);const today=calendarToday(now),stamp=civil.format(now);
  const rows=this.db.prepare(history?'SELECT * FROM medicine_doses WHERE date>=? ORDER BY date DESC,time DESC,name':'SELECT * FROM medicine_doses WHERE date=? OR confirmed IS NULL ORDER BY date,time,name').all(history?addDays(today,-30):today);
  const entries=rows.map(d=>({...d,due:d.date+' '+d.time<=stamp,overdue:d.date<today,status:d.confirmed?'confirmed':d.date+' '+d.time<=stamp?'pending':'scheduled'}));
  return {today,entries,pending:entries.filter(d=>d.status==='pending'),configured:this.settings().some(m=>m.enabled)};
 }
 due(now=Date.now()){
  const enabled=new Set(this.settings().filter(m=>m.enabled).map(m=>m.id));
  const d=this.view(now).pending.find(d=>!d.shown&&!d.overdue&&enabled.has(d.medicine));
  return d?{...d,kind:'medicine',title:d.name+' · '+d.dose,location:'',date:d.date}:null;
 }
 shown(id){this.db.prepare('UPDATE medicine_doses SET shown=1 WHERE id=?').run(id);}
 confirm(ids,source='touch',now=Date.now()){
  if(!Array.isArray(ids)||!ids.length||ids.length>30||ids.some(id=>typeof id!=='string'))throw Error('Vyberte konkrétní připomenuté léky.');
  const view=this.view(now);const rows=ids.map(id=>view.entries.find(d=>d.id===id));
  if(rows.some(d=>!d||!d.due))throw Error('Toto potvrzení nepatří k aktuální připomínce. Otevřete Léky znovu.');
  this.db.exec('BEGIN IMMEDIATE');
  try{for(const d of rows)this.db.prepare('UPDATE medicine_doses SET confirmed=?,source=?,shown=1 WHERE id=? AND confirmed IS NULL').run(now,source,d.id);this.db.exec('COMMIT');}
  catch(e){this.db.exec('ROLLBACK');throw e;}
  return {ok:true,confirmed:rows.map(d=>({id:d.id,name:d.name,date:d.date,time:d.time})),message:'Potvrzení užití je uložené.'};
 }
 voiceConfirm({ids},userText,now=Date.now()){
  // The current recorded user turn is evidence; the model's paraphrased quote is not.
  // A different case, punctuation or gender in that quote must not reject a clear self-report.
  const spoken=String(userText || '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
  if(/[?„“"«»]/.test(spoken)||! /\b(vzala|uzila|vzal|uzil)\b/.test(spoken)||! /\b(jsem|sem)\b/.test(spoken)||/\b(ne|nevzala|nevzal|neuzila|neuzil|mozna|asi|nevim|teprve|mam|maminka|rikala|rikal|rekni|rekne|reknu|rekla|rekl|slysela|slysel|cetla|cetl|kdyby|jestli|pokud|snad|pry|priklad|zitra|budu)\b/.test(spoken))return {ok:false,message:'V aktuální větě není jasné vlastní potvrzení užití. Nic se nezaznamenalo.'};
  const pending=this.view(now).pending;
  const named=pending.filter(d=>new RegExp('(?:^|[^a-z0-9])'+d.name.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?:u|y|em|i|a)?(?=$|[^a-z0-9])').test(spoken));
  if(!ids?.length&&named.length===1)ids=[named[0].id];
  if(!ids?.length){if(pending.length!==1)return {ok:false,message:'Upřesněte, které léky a který čas potvrzujete.',pending};ids=[pending[0].id];}
  const selected=ids.map(id=>pending.find(d=>d.id===id));
  const generic=/\b(leky|lek|tabletu|tablety|je|ho|ji|vsechny|vsechno)\b/.test(spoken)||/^(?:uz )?(?:(?:jsem|sem) si (?:vzala|vzal|uzila|uzil)|(?:vzala|vzal|uzila|uzil) (?:jsem|sem)(?: si)?)[.!\s]*$/.test(spoken);
  // An ambiguous plural must never silently acknowledge several different dose times.
  if(selected.some(d=>!d)||(!named.length&&!generic)|| (pending.length>1 && !selected.every(d=>named.includes(d)) && !(new Set(pending.map(d=>d.date+' '+d.time)).size===1 && ids.length===pending.length && /\b(vsechny|vsechno)\b/.test(spoken))))
    return {ok:false,message:'Upřesněte názvem, které léky a který čas užití potvrzujete.',pending};
  for(const chosen of selected){
    const same=pending.filter(d=>d.medicine===chosen.medicine);
    if(same.length<2)continue;
    const today=calendarToday(now),yesterday=addDays(today,-1);
    const dayMatch=d=>new Set(same.map(x=>x.date)).size===1||spoken.includes(d.date)||(d.date===today&&/\bdnes(ni)?\b/.test(spoken))||(d.date===yesterday&&/\b(vcer(a|ejsi))\b/.test(spoken));
    const timeMatch=d=>{const hour=Number(d.time.slice(0,2));return spoken.includes(d.time)||(hour>=5&&hour<12&&/\b(rano|ranni)\b/.test(spoken))||(hour>=12&&hour<17&&/\b(odpoledne|odpoledni|poledni)\b/.test(spoken))||(hour>=17&&/\b(vecer|vecerni)\b/.test(spoken));};
    const candidates=same.filter(d=>dayMatch(d)&&timeMatch(d));
    if(candidates.length!==1||candidates[0].id!==chosen.id)return {ok:false,message:'Upřesněte termín, například dnešní ranní lék, nebo jej potvrďte dotykem.',pending};
  }
  return this.confirm(ids,'voice',now);
 }
}
