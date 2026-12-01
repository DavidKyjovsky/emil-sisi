import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {VolumeControl} from '../lib/volume.mjs';
import {FamilyPhone} from '../lib/phone.mjs';
function harness(t,{level=.37,muted=false}={}) {
 const db=new DatabaseSync(':memory:');const store={db,config:{volume:level},async update(patch){Object.assign(this.config,patch);}};
 const actual={level,muted},events=[];let failRestore=false;
 const command=async(name,...args)=>{
  if(name==='get-volume')return 'Volume: '+actual.level+(actual.muted?' [MUTED]':'');
  if(name==='set-volume') {
   const raw=args.at(-1),next=raw.endsWith('%')?Number(raw.slice(0,-1))/100:Number(raw);
   if(failRestore && next!==1)throw Error('Speaker disconnected');
   actual.level=next;
  }
  if(name==='set-mute')actual.muted=args.at(-1)==='1';
  return '';
 };
 const make=()=>new VolumeControl(store,(type,value)=>events.push({type,...value}),{hardware:()=>true,command});
 const volume=make();t.after(async()=>{failRestore=false;await volume.close();db.close();});
 return {db,store,actual,events,volume,make,fail:v=>{failRestore=v;}};
}
test('repeated max-volume ringing restores exact prior level and mute without changing saved user volume',async t=>{
 const h=harness(t,{level:.37,muted:true});await h.volume.ring('one');await h.volume.ring('one');
 assert.deepEqual(h.actual,{level:1,muted:false});assert.equal(h.store.config.volume,.37);
 await h.volume.restoreRing('one');assert.deepEqual(h.actual,{level:.37,muted:true});
 assert.equal(h.db.prepare('SELECT count(*) n FROM ringing_volume').get().n,0);
});
test('durable snapshot survives service replacement and stale cleanup cannot change a newer ring',async t=>{
 const h=harness(t);await h.volume.ring('one');const replacement=h.make();
 await replacement.restoreRing();assert.equal(h.actual.level,.37);
 await replacement.ring('two');await replacement.restoreRing('one');assert.equal(h.actual.level,1);
 await replacement.restoreRing('two');assert.equal(h.actual.level,.37);await replacement.close();
});
test('restoration failure preserves its snapshot for retry and successful retry clears it',async t=>{
 const h=harness(t);await h.volume.ring('one');h.fail(true);await assert.rejects(h.volume.restoreRing('one'));
 assert.equal(h.db.prepare('SELECT level FROM ringing_volume').get().level,.37);
 h.fail(false);await h.volume.restoreRing('one');assert.equal(h.actual.level,.37);
});
test('an explicit user adjustment during ringing becomes the level restored after acceptance',async t=>{
 const h=harness(t);await h.volume.ring('one');await h.volume.change({level:.55});await h.volume.ring('one');
 assert.equal(h.actual.level,1);await h.volume.restoreRing('one');assert.equal(h.actual.level,.55);assert.equal(h.store.config.volume,.55);
});
test('native acceptance waits for volume restoration',async t=>{
 let restore;const sent=[];
 const volume={restoreRing:()=>new Promise(r=>restore=r)};
 const phone=new FamilyPhone({credentials:()=>({})},{pause(){}},()=>{},volume);
 const transport=phone.transport={registered:true,controller:new AbortController(),socket:{destroyed:false,write:s=>sent.push(JSON.parse(s.slice(s.indexOf(':')+1,-1))),destroy(){}}};phone.keepRegistered=true;
 phone.onEvent(transport,{type:'CALL_INCOMING',id:'call',direction:'incoming'});const id=phone.state.id;phone.ready(id);
 assert.equal(phone.accept(id),true);assert.deepEqual(sent,[]);
 restore();await new Promise(setImmediate);assert.equal(sent.at(-1).command,'accept');
 phone.onEvent(transport,{type:'CALL_CLOSED',id:'call',direction:'incoming'});restore();await phone.restoring;
 assert.equal(phone.active,false);phone.close();
});
