import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../lib/config.mjs';
import {createApp} from '../server.mjs';
import {instructions} from '../lib/prompts.mjs';

async function fixture(t) {
  const directory=await mkdtemp(join(tmpdir(),'sisi-knowledge-'));
  let store=await new Store(directory).init();
  t.after(async()=>{store.close();await rm(directory,{recursive:true,force:true});});
  return {get store(){return store;},async restart(){store.close();store=await new Store(directory).init();}};
}
const fact={topic:'přezutí auta',text:'uživatelka ještě nemá přezuté auto.',quote:'Ještě nemám přezuto.',eventDate:'',followupOn:'2026-11-12',question:'Podařilo se vám už nechat přezout auto?',state:'active'};
test('facts require actual user evidence, survive restart and update without duplicate topics',async t=>{
  const f=await fixture(t),now=Date.parse('2026-11-11T16:00:00Z');
  assert.throws(()=>f.store.knowledge.learn(fact,{userText:'Dobrý den.',source:'user-1',now}),/doložit/);
  f.store.knowledge.learn(fact,{userText:'Ještě nemám přezuto.',source:'user-1',now});
  await f.store.update({commonGuidance:'Mluv krátce a dej uživatelce prostor.',emilPersonality:'Jsi klidný a zajímáš se o zahradu.'});
  await f.restart();assert.equal(f.store.knowledge.list().length,1);
  assert.equal(f.store.config.commonGuidance,'Mluv krátce a dej uživatelce prostor.');
  assert.equal(f.store.config.emilPersonality,'Jsi klidný a zajímáš se o zahradu.');
  assert.equal(f.store.knowledge.list()[0].quote,fact.quote);
  f.store.knowledge.learn({...fact,text:'Auto má už zimní pneumatiky.',quote:'Už mám přezuto.',followupOn:'',question:'',state:'resolved'},{userText:'Už mám přezuto.',source:'user-2',now});
  assert.equal(f.store.knowledge.list().length,1);assert.equal(f.store.knowledge.candidate(Date.parse('2026-11-13T12:00:00Z')),null);
  await f.store.update({memoryEnabled:false});
  assert.equal(f.store.knowledge.context(),null);assert.deepEqual(f.store.knowledge.search(''),[]);
  assert.throws(()=>f.store.knowledge.learn(fact,{userText:fact.quote,source:'user-3',now}),/vypnuté/);
});

test('voice fact tools require the active user transcript, never assistant speech or another session',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'sisi-voice-facts-'));
  const app=await createApp({directory,fetcher:async()=>new Response('v=0\r\n')});
  await app.store.update({provider:'openai',openaiKey:'test'});const base=await app.listen(0);
  t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
  const {token}=await (await fetch(base+'/api/bootstrap')).json();
  const post=(path,body)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json','X-Eva-Token':token},body:JSON.stringify(body)}).then(r=>r.json());
  await post('/api/realtime',{owner:'voice',sdp:'v=0\r\n'});
  await post('/api/voice-memory',{owner:'voice',item:'first',role:'assistant',text:fact.quote});
  const call=(id,owner='voice')=>post('/api/tools',{name:'learn_fact',args:fact,callId:id,owner,turn:'first'});
  assert.equal((await call('before-user')).ok,false);
  await post('/api/voice-memory',{owner:'voice',item:'first',role:'user',text:fact.quote});
  assert.equal((await call('other-session','other')).ok,false);
  assert.equal((await call('real-user')).ok,true);
  assert.equal(app.store.knowledge.list()[0].quote,fact.quote);
});

test('follow-ups respect Prague date, a shared 24-hour limit, topic closure and no repeated question',async t=>{
  const f=await fixture(t);
  f.store.knowledge.learn(fact,{manual:true,now:Date.parse('2026-11-10T12:00:00Z')});
  assert.equal(f.store.knowledge.candidate(Date.parse('2026-11-11T22:59:00Z')),null);
  const at=Date.parse('2026-11-11T23:05:00Z');
  assert.equal(f.store.knowledge.candidate(at).topic,fact.topic);
  assert.equal(f.store.knowledge.claim(fact.topic,at).ok,true);
  await f.restart();assert.equal(f.store.knowledge.candidate(at+86400000),null);
  f.store.knowledge.learn({...fact,topic:'zahrada',text:'Plánovala práci na zahradě.'},{manual:true,now:at});
  assert.equal(f.store.knowledge.claim('zahrada',at+1000).ok,false);
  assert.equal(f.store.knowledge.claim('zahrada',at+86400000).ok,true);
  f.store.knowledge.learn({...fact,topic:'lékař',state:'avoid'},{manual:true,now:at});
  assert.equal(f.store.knowledge.candidate(at+2*86400000),null);
});

test('guidance and fact management are authenticated, preserve custom text and reject stale edits',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'sisi-guidance-'));
  const app=await createApp({directory});const base=await app.listen(0);
  t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
  assert.equal((await fetch(base+'/api/guidance')).status,403);
  assert.equal((await fetch(base+'/api/knowledge')).status,403);
  const {token}=await (await fetch(base+'/api/bootstrap')).json();
  const headers={'Content-Type':'application/json','X-Eva-Token':token};
  const get=path=>fetch(base+path,{headers}).then(r=>r.json());
  const post=(path,data)=>fetch(base+path,{method:'POST',headers,body:JSON.stringify(data)});
  const original=await get('/api/guidance');
  const edit={version:original.version,values:{...original.values,emilPersonality:'Mluv stručně. Na přání vysvětli, jak fungují věci.'}};
  assert.equal((await post('/api/guidance',edit)).status,200);
  assert.equal((await post('/api/guidance',edit)).status,409);
  assert.match((await get('/api/guidance')).effective,/Na přání vysvětli/);
  assert.match(instructions({...app.store.config,name:'Emil',voice:'ash'}),/Na přání vysvětli/);
  assert.doesNotMatch((await get('/api/guidance?profile=sisi')).effective,/Na přání vysvětli/);
  await post('/api/knowledge',{action:'save',fact:{...fact,version:0}});
  assert.equal((await post('/api/knowledge',{action:'save',fact:{...fact,version:0}})).status,400);
  assert.equal((await post('/api/knowledge',{action:'forget',topic:fact.topic,version:0})).status,409);
  assert.equal((await post('/api/knowledge',{action:'forget',topic:fact.topic,version:1})).status,200);
});
