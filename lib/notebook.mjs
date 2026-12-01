import {randomUUID} from 'node:crypto';
const normalize=s=>s.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('cs');
const text=(v,max,label)=>{if(typeof v!=='string'||!v.trim()||v.length>max)throw Error(label+' má mít 1 až '+max+' znaků.');return v.trim();};
export class Notebook {
 constructor(db){
  this.db=db;this.selection={mode:'browse',id:''};
  db.exec(`CREATE TABLE IF NOT EXISTS notebook_notes(id TEXT PRIMARY KEY,title TEXT NOT NULL,text TEXT NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL,version INTEGER NOT NULL,archived INTEGER NOT NULL DEFAULT 0,request_key TEXT UNIQUE);
  CREATE TABLE IF NOT EXISTS notebook_versions(note TEXT NOT NULL,version INTEGER NOT NULL,title TEXT NOT NULL,text TEXT NOT NULL,archived INTEGER NOT NULL,at TEXT NOT NULL,PRIMARY KEY(note,version));`);
 }
 entry(row){if(!row)return null;const {request_key,...note}=row;return {...note,archived:!!note.archived};}
 read(id=this.selection.id){return this.entry(this.db.prepare('SELECT * FROM notebook_notes WHERE id=?').get(id));}
 list({query='',archived=false,offset=0}={}){
  if(typeof query!=='string'||query.length>200||typeof archived!=='boolean'||!Number.isInteger(offset)||offset<0)throw Error('Neplatné hledání v zápisníku.');
  const terms=normalize(query).split(/\s+/).filter(Boolean);
  const all=this.db.prepare('SELECT * FROM notebook_notes WHERE archived=? ORDER BY updated DESC,rowid DESC').all(Number(archived))
   .filter(n=>terms.every(t=>normalize(n.title+' '+n.text).includes(t)));
  const entries=all.slice(offset,offset+40).map(n=>this.entry(n));
  return {entries,total:all.length,offset,nextOffset:offset+entries.length<all.length?offset+entries.length:null,query,archived};
 }
 focus({mode='browse',id=''}={}){
  if(!['browse','create','read','edit'].includes(mode)||typeof id!=='string'||(['read','edit'].includes(mode)&&!this.read(id)))throw Error('Poznámku se nepodařilo vybrat.');
  this.selection={mode,id:['read','edit'].includes(mode)?id:''};return this.context();
 }
 context(){return {mode:this.selection.mode,note:this.selection.id?this.read(this.selection.id):null,pendingDeletion:this.deletion?.view()||null};}
 save({id='',title,text:body,version=0},requestKey=null){
  title=text(title,100,'Název');body=text(body,4000,'Poznámka');
  if(typeof id!=='string'||!Number.isInteger(version))throw Error('Neplatná poznámka.');
  if(!id&&requestKey){const old=this.db.prepare('SELECT * FROM notebook_notes WHERE request_key=?').get(requestKey);if(old)return this.entry(old);}
  const now=new Date().toISOString();
  if(!id){id=randomUUID();this.db.prepare('INSERT INTO notebook_notes VALUES(?,?,?,?,?,1,0,?)').run(id,title,body,now,now,requestKey);}
  else this.change(id,version,n=>({...n,title,text:body,updated:now}));
  return this.read(id);
 }
 change(id,version,update){
  const n=this.read(id);if(!n)throw Error('Poznámka už není dostupná.');
  if(n.version!==version)throw Error('Poznámka se mezitím změnila. Nejprve ji znovu přečtěte.');
  const next=update(n);this.db.exec('BEGIN IMMEDIATE');
  try{
   this.db.prepare('INSERT INTO notebook_versions VALUES(?,?,?,?,?,?)').run(n.id,n.version,n.title,n.text,Number(n.archived),n.updated);
   const changed=this.db.prepare('UPDATE notebook_notes SET title=?,text=?,archived=?,updated=?,version=version+1 WHERE id=? AND version=?').run(next.title,next.text,Number(next.archived),next.updated,id,version);
   if(changed.changes!==1)throw Error('Poznámka se mezitím změnila.');
   this.db.exec('COMMIT');
  }catch(e){this.db.exec('ROLLBACK');throw e;}
  return this.read(id);
 }
 remove(id,version){
  if(typeof id!=='string'||!id||!Number.isInteger(version)||version<1)throw Error('Neplatná poznámka.');
  this.db.exec('BEGIN IMMEDIATE');
  try {
   const note=this.read(id);
   if(!note||note.version!==version)throw Error('Poznámka se mezitím změnila. Otevřete ji znovu a zkontrolujte text.');
   this.db.prepare('DELETE FROM notebook_versions WHERE note=?').run(id);
   this.db.prepare('DELETE FROM notebook_notes WHERE id=? AND version=?').run(id,version);
   this.db.exec('COMMIT');
  }catch(e){this.db.exec('ROLLBACK');throw e;}
  if(this.selection.id===id)this.focus({mode:'browse'});
  return {ok:true,id,message:'Poznámka smazána.'};
 }
 archive(id,version,archived=true){return this.change(id,version,n=>({...n,archived,updated:new Date().toISOString()}));}
}
