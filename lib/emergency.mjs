import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
export class Emergency {
 constructor(db,phone,emit,{countdownMs=5000,wait=delay}={}){
  Object.assign(this,{db,phone,emit,countdownMs,wait});
  db.exec('CREATE TABLE IF NOT EXISTS emergency_runs(id TEXT PRIMARY KEY,state TEXT NOT NULL)');
  const last=db.prepare('SELECT state FROM emergency_runs ORDER BY rowid DESC LIMIT 1').get();this.state=last?JSON.parse(last.state):null;
  if(this.state?.active){this.state.active=false;this.state.status='interrupted';this.state.message='Volání přerušil restart. Není potvrzené předání žádosti.';this.save();}
 }
 save(){this.db.prepare('INSERT INTO emergency_runs VALUES(?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state').run(this.state.id,JSON.stringify(this.state));this.emit('emergency',this.state);}
 start(){
  if(this.state?.active)return this.state;
  if(this.phone.active)throw Error('Právě probíhá telefonní hovor.');
  this.controller=new AbortController();
  const credentials=this.phone.settings.credentials();
  // Skip optional blanks and deduplicate numbers from older configurations too.
  const seen=new Set(),recipients=['david','honza','third'].filter(who=>{
   const number=credentials?.[who];if(!number||seen.has(number))return false;seen.add(number);return true;
  });
  this.state={id:randomUUID(),active:true,status:'countdown',deadline:Date.now()+this.countdownMs,results:[],recipients,message:'Za chvíli zavolám pomoc.'};
  if(!recipients.length){this.state.active=false;this.state.status='failed';this.state.message='Telefonní čísla nejsou nastavená. Volání neproběhlo.';this.save();return this.state;}
  this.save();this.running=this.run(this.controller.signal);return this.state;
 }
 async run(signal){
  try{
   await this.wait(this.countdownMs,undefined,{signal});
   const contacts=this.state.recipients.filter(who=>this.phone.settings.credentials()?.[who]);const retry=[];
   for(const who of contacts){if(!await this.attempt(who,1,signal))retry.push(who);}
   for(const who of retry)await this.attempt(who,2,signal);
   signal.throwIfAborted();this.state.active=false;this.state.status='finished';
   this.state.message=this.state.results.some(r=>r.status==='played')?'Volání skončilo. Níže je výsledek pro každého.':'Žádost se nepodařilo přehrát do žádného hovoru.';this.save();
  }catch(error){
   this.state.active=false;this.state.status=signal.aborted?'cancelled':'failed';this.state.message=signal.aborted?'Další volání bylo zrušeno.':'Volání se přerušilo. Předání žádosti není potvrzené.';this.save();
  }
 }
 async attempt(contact,attempt,signal){
  signal.throwIfAborted();
  this.state.status='calling';this.state.message='Volám '+(this.phone.settings.contacts?.().find(c=>c.id===contact)?.callAs || {david:'prvnímu kontaktu',honza:'druhému kontaktu',third:'třetímu kontaktu'}[contact])+(attempt===2?' podruhé.':'.');this.save();
  this.phone.start(contact,{alert:true});const session=this.phone.session;
  if(!session?.alert){this.state.results.push({contact,attempt,status:'failed',message:'Telefon nebyl připravený.'});this.save();return false;}
  this.callId=session.id;this.phone.ready(session.id);
  // Bound each attempt, including reconnect and native hangup cleanup.
  const deadline=Date.now()+70000;
  while(this.phone.session===session){
   signal.throwIfAborted();if(Date.now()>deadline){this.phone.hangup(session.id,'failed');await this.wait(2000);if(this.phone.session===session&&this.phone.transport)this.phone.dropTransport(this.phone.transport);break;}
   await this.wait(100,undefined,{signal});
  }
  this.callId=null;signal.throwIfAborted();
  const played=!!session.messagePlayed;
  this.state.results.push({contact,attempt,status:played?'played':'unanswered',message:played?'Zpráva přehrána do hovoru.':'Zpráva nebyla celá přehrána.'});this.save();return played;
 }
 async cancel(){if(!this.state?.active)return this.state;this.controller.abort();if(this.callId)this.phone.hangup(this.callId);await this.running;return this.state;}
 async close(){await this.cancel();await this.running;}
}
