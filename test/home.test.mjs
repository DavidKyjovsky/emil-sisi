import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp,rm} from 'node:fs/promises';
import {HomeDisplay} from '../lib/home-display.mjs';
import {createApp} from '../server.mjs';
import {wantsWebHome} from '../public/core.js';

test('home commands are independent of which panel is open and exclude dictated sentences and negation',()=>{
  for (const text of ['Jdi na hlavní stránku.', 'Hej Sisi, přejdi na hlavní stránku, prosím.', 'Vrať mě na hlavní stránku.', 'Zpátky na hlavní obrazovku.','Hej Emile, vrať mě na hlavní obrazovku, prosím.','Ukaž mi obličej.','Zpět domů','Vrať se zpátky na úvodní obrazovku']) assert.equal(wantsWebHome(text,false),true,text);
  for (const text of ['Jdi na hlavní stránku rozhlasu.', 'Nechci jít na hlavní stránku.', 'Napiš rodině: jdi na hlavní stránku.', 'Napiš rodině: zpátky na hlavní obrazovku.','Nechci zpátky na hlavní obrazovku','Jak se dostanu domů?','Zpátky o stránku','Už jsme dorazili domů.']) assert.equal(wantsWebHome(text,true),false,text);
  assert.equal(wantsWebHome('domů',true),true);
  assert.equal(wantsWebHome('domů',false),false);
});

test('home is not confirmed by a sent event, an obsolete receipt, or a superseded display',async()=>{
  let event;
  const home=new HomeDisplay((type,data)=>{event={type,...data};},30);
  const first=home.request();
  assert.equal(event.type,'home-screen');
  assert.equal(home.receive('obsolete',true),false);
  assert.equal((await first).displayed,false);
  const second=home.request();const old=event.id;
  home.finish(false);
  assert.equal((await second).ok,false);
  const third=home.request();
  assert.equal(home.receive(old,true),false);
  assert.equal(home.receive(event.id,true),true);
  assert.deepEqual(await third,{ok:true,displayed:true,message:'Hotovo.'});
});

test('text return hides an accepted message and waits for the appliance, not remote management',async t=>{
  const directory=await mkdtemp('/tmp/sisi-home-');
  const app=await createApp({directory,managementHost:'127.0.0.1:4320',fetcher:()=>{throw Error('Unexpected model/Telegram request');},browser:{close:async()=>{}}});
  const base=await app.listen(0);
  t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
  const token=(await (await fetch(base+'/api/bootstrap')).json()).token;
  app.tools.draft.edit('start','Už jsme dorazili domů.','dictation');
  await app.tools.draft.send('Už jsme dorazili domů.','yes',async()=>({ok:true,status:'accepted'}));
  const request=(path,body,remote=false,auth=token)=>new Promise((resolve,reject)=>{
    const req=http.request(base+path,{method:body?'POST':'GET',headers:{...(remote?{Host:'127.0.0.1:4320'}:{}),'X-Sisi-Token':auth,'Content-Type':'application/json'}},res=>{
      let text='';res.on('data',v=>text+=v);res.on('end',()=>resolve({status:res.statusCode,data:JSON.parse(text)}));
    });req.on('error',reject);req.end(body?JSON.stringify(body):undefined);
  });
  let settled=false;
  const returning=app.agent.respond('home-test','Zpátky na hlavní obrazovku.').then(value=>{settled=true;return value;});
  assert.equal(app.tools.draft.view().visible,false);
  const id=app.tools.home.pending.id;
  const remote=(await request('/api/bootstrap',undefined,true)).data;
  assert.equal((await request('/api/home-seen',{id,displayed:true},true,remote.token)).status,403);
  assert.equal(settled,false);
  assert.equal((await request('/api/home-seen',{id:'old',displayed:true})).data.ok,false);
  assert.equal(settled,false);
  await request('/api/home-seen',{id,displayed:true});
  assert.equal((await returning).text,'Hotovo.');
  assert.equal(app.tools.draft.view().status,'accepted');
  assert.equal((await request('/api/bootstrap')).data.familyDraft.visible,false);
  const missing=app.agent.respond('missing','Zpátky na hlavní obrazovku.');
  app.tools.home.finish(false);
  assert.equal((await missing).text,'Návrat se nepodařilo ověřit.');
});
