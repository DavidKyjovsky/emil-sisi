import http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../lib/config.mjs';
import {Recordings,recordingCatalogue,helpWave} from '../lib/recordings.mjs';
import {defaultContacts,validateContacts,matchPhoneRequest} from '../public/contacts.js';
import {createApp} from '../server.mjs';
const custom=defaultContacts.map((c,i)=>({...c,...[{name:'Petr',callAs:'Petrovi'},{name:'Eva',callAs:'Evě'},{name:'Sestra',callAs:'sestře'}][i]}));
test('configured contact names resolve without assuming a particular family, and do not accept quotes or negation',()=>{
 assert.deepEqual(validateContacts(custom),custom);
 for(const prefix of ['Hej, Emile, ','Hej Sisi ',''])assert.equal(matchPhoneRequest(prefix+'zavolej prosím Petrovi.',custom),'david');
 assert.equal(matchPhoneRequest('Zavolej Evě.',custom),'honza');assert.equal(matchPhoneRequest('Zavolej sestře.',custom),'third');
 assert.equal(matchPhoneRequest('Zavolej třetímu kontaktu.',custom),'third');
 for(const text of ['Nevolej Petrovi.','„Zavolej Petrovi.“','Napiš poznámku zavolej Petrovi.','Zavolej Petrovi zítra.'])assert.equal(matchPhoneRequest(text,custom),null);
 assert.throws(()=>validateContacts(custom.map(c=>({...c,callAs:'Petrovi'}))));
});
test('recordings persist, deduplicate synthesis, prefer natural speech, and invalidate only changed definitions',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'emil-recordings-')),store=await new Store(directory).init();
 t.after(async()=>{store.close();await rm(directory,{recursive:true,force:true});});
 await store.update({contacts:custom,openaiKey:'synthetic'});
 let paid=0,local=0;const audio=Buffer.from('RIFF synthetic audio');
 const options={synthesize:async(text,config,key)=>{assert.equal(key,'synthetic');assert.ok(text);paid++;return audio;},execute:async(command,args)=>{
  assert.equal(command,'espeak-ng');local++;await writeFile(args[args.indexOf('-w')+1],audio);
 }};
 const recordings=new Recordings(store,options);
 assert.match(recordingCatalogue(store.config)['pozdrav-emil-voldavid'].text,/Volá Petr/);
 const fallback=await recordings.ensure('pozdrav-emil-voldavid');assert.equal(local,1);
 const paths=await Promise.all(Array.from({length:5},()=>recordings.ensure('pozdrav-emil-voldavid',{natural:true})));
 assert.equal(new Set(paths).size,1);assert.equal(paid,1);assert.notEqual(paths[0],fallback);
 assert.equal(await new Recordings(store,options).ensure('pozdrav-emil-voldavid'),paths[0]);
 await store.update({contacts:custom.map((c,i)=>i?c:{...c,name:'Pavel',callAs:'Pavlovi'})});
 assert.notEqual(await recordings.ensure('pozdrav-emil-voldavid',{natural:true}),paths[0]);assert.equal(paid,2);
 const fail=new Recordings(store,{...options,synthesize:async()=>{throw Error('offline');}});
 await assert.rejects(fail.ensure('help',{natural:true}),/offline/);
 assert.equal((await readdir(join(directory,'recordings'))).some(f=>f.includes('.tmp')),false);
 assert.deepEqual(await readFile(paths[0]),audio);
});
test('new installation has no personal data; setup and paid generation are management-only',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'emil-setup-'));let syntheses=0;
 const app=await createApp({directory,managementHost:'127.0.0.1:4320',autoPhone:false,autoDescribePhotos:false,browser:{close:async()=>{}},
  fetcher:async()=>{throw Error('Unexpected provider request');},recordingOptions:{synthesize:async()=>{syntheses++;return Buffer.from('RIFF synthetic');}}});
 const base=await app.listen(0);t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
 const request=(url,options={})=>new Promise((resolve,reject)=>{
  const req=http.request(url,options,res=>{const chunks=[];res.on('data',v=>chunks.push(v));res.on('end',()=>resolve(new Response(Buffer.concat(chunks),{status:res.statusCode,headers:res.headers})));});
  req.on('error',reject);req.end(options.body);
 });
 const remote={'Host':'127.0.0.1:4320'};
 const local=await (await request(base+'/api/bootstrap')).json();
 assert.equal((await request(base+'/api/setup',{headers:{'X-Sisi-Token':local.token}})).status,403);
 assert.equal((await request(base+'/setup.js')).status,404);
 const admin=await (await request(base+'/api/bootstrap',{headers:remote})).json();
 assert.equal(admin.config.aboutUser,'');assert.equal(admin.config.birthDate,'');
 assert.equal(app.store.db.prepare('SELECT COUNT(*) AS n FROM calendar_entries').get().n,0);
 const headers={...remote,'Content-Type':'application/json','X-Sisi-Token':admin.token};
 const post=(path,value)=>request(base+path,{method:'POST',headers,body:JSON.stringify(value)});
 assert.equal((await post('/api/config',{openaiKey:'synthetic',contacts:custom})).status,200);
 const state=await(await request(base+'/api/setup',{headers})).json();assert.equal(state.aiKey,true);assert.equal(state.configured,false);
 assert.equal((await post('/api/setup/audio',{id:'help'})).status,200);assert.equal((await post('/api/setup/audio',{id:'help'})).status,200);assert.equal(syntheses,1);
 assert.equal((await post('/api/setup/audio',{id:'../../file'})).status,400);
 assert.equal((await post('/api/config',{setupComplete:true})).status,200);
 assert.equal((await(await request(base+'/api/setup',{headers})).json()).configured,true);
});

test('help audio repeats the entire custom message three times with quiet gaps and measured duration',async t=>{
 const pcm=Buffer.alloc(16000,32),wave=helpWave(pcm);
 assert.equal(wave.length,44+7*16000);assert.equal(wave.readUInt32LE(24),8000);
 for(const second of [1,3,5])assert.deepEqual(wave.subarray(44+second*16000,44+(second+1)*16000),pcm);
 for(const second of [0,2,4,6])assert.ok(wave.subarray(44+second*16000,44+(second+1)*16000).every(v=>v===0));
 assert.throws(()=>helpWave(Buffer.alloc(31*16000)));
 const directory=await mkdtemp(join(tmpdir(),'emil-help-wave-')),store=await new Store(directory).init();
 t.after(async()=>{store.close();await rm(directory,{recursive:true,force:true});});
 const recordings=new Recordings(store,{execute:async(command,args)=>{
  await writeFile(command==='espeak-ng'?args[args.indexOf('-w')+1]:args.at(-1),command==='espeak-ng'?wave:pcm);
 }});
 const audio=await recordings.helpAudio();assert.equal(audio.durationMs,7200);assert.deepEqual(await readFile(audio.path),wave);
});
