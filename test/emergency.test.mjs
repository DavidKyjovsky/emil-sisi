import test from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import {Emergency} from '../lib/emergency.mjs';import {setTimeout as delay} from 'node:timers/promises';
function setup(t,{honza=true,third=false,failFirst=false,countdownMs=1}={}){
 const db=new DatabaseSync(':memory:');const calls=[],events=[];
 const phone={settings:{credentials:()=>({david:'dummy-david',honza:honza?'dummy-honza':'',third:third?'dummy-third':''})},get active(){return !!this.session;},start(who,options){assert.equal(options.alert,true);this.session={id:String(calls.length),contact:who,alert:true};calls.push(who);},ready(){const session=this.session;setTimeout(()=>{session.messagePlayed=!(failFirst&&calls.length===1);this.session=null;},1);},hangup(){this.session=null;}};
 const emergency=new Emergency(db,phone,(_,s)=>events.push(structuredClone(s)),{countdownMs});t.after(async()=>{await emergency.close();db.close();});return {db,phone,emergency,calls,events};
}
test('help calls both contacts in order and retries only unfinished delivery once',async t=>{
 const h=setup(t,{failFirst:true});h.emergency.start();h.emergency.start();await h.emergency.running;
 assert.deepEqual(h.calls,['david','honza','david']);assert.equal(h.emergency.state.active,false);assert.deepEqual(h.emergency.state.results.map(r=>r.status),['unanswered','played','played']);
});
test('countdown cancellation never dials; optional blank is skipped; reboot never replays a request',async t=>{
 const h=setup(t,{honza:false,countdownMs:20});h.emergency.start();h.emergency.cancel();await h.emergency.running;assert.deepEqual(h.calls,[]);assert.deepEqual(h.emergency.state.recipients,['david']);assert.deepEqual(h.emergency.state.results,[]);
 h.db.prepare('UPDATE emergency_runs SET state=?').run(JSON.stringify({...h.emergency.state,active:true,status:'calling'}));const restored=new Emergency(h.db,h.phone,()=>{});assert.equal(restored.state.status,'interrupted');assert.deepEqual(h.calls,[]);
});
test('cancel during first call prevents second and retry',async t=>{
 const h=setup(t);h.phone.ready=()=>{};h.emergency.start();await delay(10);h.emergency.cancel();await h.emergency.running;assert.deepEqual(h.calls,['david']);assert.equal(h.phone.active,false);
});
test('all three configured contacts are called; legacy test flag cannot silently restrict delivery',async t=>{
 const h=setup(t,{third:true,failFirst:true});
 h.db.exec('CREATE TABLE emergency_settings(id INTEGER PRIMARY KEY,david_only INTEGER); INSERT INTO emergency_settings VALUES(1,1)');
 const contacts=h.phone.settings.credentials();h.emergency.start();await h.emergency.running;
 assert.deepEqual(h.calls,['david','honza','third','david']);assert.deepEqual(h.phone.settings.credentials(),contacts);
 const restored=new Emergency(h.db,h.phone,()=>{},{countdownMs:1});restored.start();await restored.running;assert.deepEqual(h.calls.slice(4),['david','honza','third']);await restored.close();
});
test('gaps, duplicate legacy numbers and entirely empty configuration do not create extra calls',async t=>{
 const h=setup(t,{honza:false,third:true});h.emergency.start();await h.emergency.running;assert.deepEqual(h.calls,['david','third']);
 h.calls.length=0;h.phone.settings.credentials=()=>({david:'same',honza:'same',third:'same'});h.emergency.start();await h.emergency.running;assert.deepEqual(h.calls,['david']);
 h.calls.length=0;h.phone.settings.credentials=()=>null;h.emergency.start();assert.equal(h.emergency.state.active,false);assert.equal(h.emergency.state.status,'failed');assert.deepEqual(h.calls,[]);
});
