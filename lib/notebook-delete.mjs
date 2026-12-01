import {randomUUID} from 'node:crypto';
const clean=s=>String(s||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[.,!]/g,' ').trim().replace(/\s+/g,' ');
export const deletionScope=turn=>typeof turn==='string'&&turn.includes('/')?turn.slice(0,turn.lastIndexOf('/')):'';
export function deletionAnswer(text){
 const s=clean(text);
 if(['ano','ano prosim','ano smazat','ano smaz ji','smazat','smaz ji','smaz to','ano smaz to'].includes(s))return true;
 if(['ne','ne prosim','ne dekuji','ne diky','ne nemaz','nemaz','nemaz ji','nesmazat','zrusit','zrus to','nech ji','ponechat','ne ponechat'].includes(s))return false;
 return null;
}
// Ephemeral consent: exact note/version, live conversation, new user turn,
// audible question completed, fresh literal consent. Never recovered on restart.
export class NotebookDeletion {
 constructor(book,emit=()=>{},now=Date.now){this.book=book;this.emit=emit;this.now=now;this.pending=null;this.last=new Map();}
 view(){if(this.pending&&this.now()>=this.pending.expires)this.cancel();const p=this.pending;return p?{id:p.id,version:p.version,title:p.title,ready:p.ready,expires:p.expires}:null;}
 observe(turn,text){
  const scope=deletionScope(turn);if(!scope)return;
  const previous=this.last.get(scope);this.last.set(scope,{turn,text});if(this.last.size>20)this.last.delete(this.last.keys().next().value);
  const p=this.pending;
  if(p&&p.scope===scope&&turn!==p.turn&&previous?.turn!==turn){
   // Any intervening topic or negative answer invalidates a later bare "ano".
   if(!p.ready||(p.answerTurn&&p.answerTurn!==turn)||deletionAnswer(text)!==true)this.cancel();
   else p.answerTurn=turn;
  }
 }
 begin(id,version,turn){
  const scope=deletionScope(turn),last=this.last.get(scope),note=this.book.read(id);
  if(!scope||!last||last.turn!==turn||!last.text.trim())throw Error('Nejprve požádejte o smazání v rozhovoru.');
  if(!note||note.version!==version)throw Error('Poznámka se změnila. Nejprve ji znovu přečtěte.');
  this.cancel();
  const token=randomUUID(),question=`Opravdu smazat poznámku „${note.title}“? Stačí říct ano, nebo ne.`;
  this.pending={token,id,version,title:note.title,scope,turn,question,ready:false,expires:this.now()+90000};
  this.timer=setTimeout(()=>this.cancel(token),90000);this.timer.unref?.();
  return {token,question};
 }
 ready(token,scope){const p=this.pending;if(!this.view()||p.token!==token||p.scope!==scope||this.last.get(scope)?.turn!==p.turn)return false;p.ready=true;return true;}
 cancel(token){if(!this.pending||(token&&token!==this.pending.token))return false;clearTimeout(this.timer);this.pending=null;this.emit('notebook-delete-state',{closed:true});return true;}
 confirm(id,version,turn,text){
  const p=this.pending,scope=deletionScope(turn),last=this.last.get(scope);
  if(!this.view()||!p.ready||p.scope!==scope||p.turn===turn||p.answerTurn!==turn||last?.turn!==turn||last.text!==text||deletionAnswer(text)!==true||p.id!==id||p.version!==version)
   return {ok:false,message:'Smazání není potvrzené. Poznámka zůstává.'};
  return this.remove(p);
 }
 touch(token,id,version){const p=this.pending;if(!this.view()||p.token!==token||p.id!==id||p.version!==version)throw Error('Potvrzení už neplatí. Otevřete poznámku znovu.');return this.remove(p);}
 remove(p){
  try {const result=this.book.remove(p.id,p.version);this.emit('notebook-updated',{});return result;}
  finally{this.cancel(p.token);}
 }
}
