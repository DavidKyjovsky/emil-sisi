import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createApp} from '../server.mjs';
import {nextMorning} from '../lib/telegram.mjs';

const jpg=await readFile(new URL('./fixtures/tiny.jpg',import.meta.url));
async function harness(t,fetcher=()=>{throw new Error('unexpected external request');}, options={}) {
  let app,url,headers;
  const directory=await mkdtemp(join(tmpdir(),'sisi-family-'));
  async function boot() {app=await createApp({directory,fetcher,browser:{close:async()=>{}},autoDescribePhotos:false,...options});url=await app.listen(0);
    headers={'X-Sisi-Token':(await (await fetch(url+'/api/bootstrap')).json()).token};}
  await boot();
  t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
  return {get app(){return app;},get url(){return url;},get headers(){return headers;},
    restart:async()=>{await app.close();await boot();},
    get:path=>fetch(url+path,{headers}).then(r=>r.json()),
    post:(path,data,extra={})=>fetch(url+path,{method:'POST',headers:{...headers,'Content-Type':'application/json',...extra},body:JSON.stringify(data)}),
    tool:(name,args)=>fetch(url+'/api/tools',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({name,args,callId:randomUUID()})}).then(r=>r.json())};
}
test('Emil and Sisi share durable text and voice context; forgetting and turning off memory invalidate it',async t=>{
  const prompts=[];
  const h=await harness(t,async (url,req)=>{
    if(url.endsWith('/calls')) {prompts.push(JSON.parse(req.body.get('session')).instructions);return new Response('v=0\r\n');}
    prompts.push(JSON.parse(req.body).instructions);
    return Response.json({output:[{type:'message',content:[{type:'output_text',text:'O zahradě si rádi popovídáme.'}]}]});
  });
  await h.post('/api/config',{provider:'openai',openaiKey:'synthetic-test',aboutUser:'Přeje si vykat.'});
  const chat=text=>h.post('/api/chat',{sessionId:'same-tab',text});
  assert.equal((await chat('Pěstuji modré kosatce.')).status,200);
  assert.equal((await (await chat('Chci mluvit se Sisi')).json()).text.includes('Sisi'),true);
  const voice=async owner=>(await h.post('/api/realtime',{owner,sdp:'v=0\r\n'})).json();
  assert.equal((await voice('first')).voice,'sage');
  assert.match(prompts.at(-1),/Pěstuji modré kosatce/);assert.match(prompts.at(-1),/ženském rodě/);
  const turn={owner:'first',item:'audio-item',role:'user',text:'V sobotu přijdou vnoučata.'};
  assert.equal((await h.post('/api/voice-memory',{...turn,owner:'wrong'})).status,409);
  await h.post('/api/voice-memory',turn);await h.post('/api/voice-memory',turn);
  await h.post('/api/voice-memory',{...turn,role:'assistant',item:'speech',text:'Na co se těšíte?'});
  await h.restart();
  await chat('O čem jsme se bavili?');
  assert.match(prompts.at(-1),/modré kosatce/);assert.match(prompts.at(-1),/vnoučata/);assert.match(prompts.at(-1),/Přeje si vykat/);
  assert.equal((await h.tool('recall_conversations',{query:'vnoucata'})).results.length,1);
  await chat('Přepni na Emila');assert.equal((await voice('second')).voice,'ash');assert.match(prompts.at(-1),/mužském rodě/);
  await h.post('/api/config',{memoryEnabled:false});assert.equal((await h.post('/api/voice-memory',{...turn,owner:'second'})).status,409);
  await chat('Toto je soukromé.'); assert.doesNotMatch(prompts.at(-1),/vnoučata|kosatce/);
  await h.post('/api/config',{memoryEnabled:true});assert.equal((await h.tool('recall_conversations',{query:'soukrome'})).results.length,0);
  await h.post('/api/forget-history',{});await h.restart();
  assert.equal((await h.tool('recall_conversations',{query:''})).results.length,0);
});

test('caption search reaches the display through text and both voice profiles with the same guide',async t=>{
  const sessions=[],queries=[],results=[];
  const h=await harness(t,async(url,req)=>{
    if(url.endsWith('/calls')) {sessions.push(JSON.parse(req.body.get('session')));return new Response('v=0\r\n');}
    const request=JSON.parse(req.body);queries.push(request);
    const result=request.input.find(x=>x.type==='function_call_output');
    if(result) {results.push(JSON.parse(result.output));return Response.json({output:[{type:'message',content:[{type:'output_text',text:'Tady je fotka se žábou.'}]}]});}
    return Response.json({output:[{type:'function_call',name:'search_photos',call_id:randomUUID(),arguments:JSON.stringify({query:'žába',period:'all',from:'',to:''})}]});
  });
  const frog=randomUUID();h.app.store.gallery.add(frog,'Žába na zahradě',jpg,{display:false});
  h.app.store.gallery.add(randomUUID(),'Vnoučata',jpg,{display:false});
  await h.app.store.update({provider:'openai',openaiKey:'synthetic-test'});
  for(const profile of ['emil','sisi']) {
    await h.tool('select_profile',{profile});
    const chat=await h.post('/api/chat',{sessionId:randomUUID(),text:'Ukaž mi fotku s žábou.'});
    assert.equal(chat.status,200);assert.equal(results.at(-1).id,frog);
    assert.equal((await h.get('/api/bootstrap')).display.id,frog);
    assert.ok(queries.at(-1).tools.some(x=>x.name==='search_photos'));
    assert.match(queries.at(-1).instructions,/search_photos\(query, period, from, to\)/);
    await h.tool('show_photo',{which:'close'});
    const owner='search-'+profile;
    assert.equal((await h.post('/api/realtime',{owner,sdp:'v=0\r\n'})).status,200);
    assert.ok(sessions.at(-1).tools.some(x=>x.name==='search_photos'));
    assert.match(sessions.at(-1).instructions,/search_photos\(query, period, from, to\)/);
    const r=await h.tool('search_photos',{query:'žábou',period:'all',from:'',to:''});
    assert.equal(r.displayed,true);assert.equal(r.id,frog);
    const missing=await h.tool('search_photos',{query:'slon',period:'all',from:'',to:''});
    assert.equal(missing.total,0);assert.equal(missing.displayed,false);
    assert.equal((await h.get('/api/bootstrap')).display.id,frog);
    await h.post('/api/realtime-end',{owner});
  }
  await h.restart();
  assert.equal((await h.tool('show_photo',{which:'next'})).id,frog);
});

test('offline gallery delivery, idempotent upload, authenticated bytes and display confirmation after restart',async t=>{
  const h=await harness(t), id=randomUUID();
  async function upload(key,bytes,caption='Rodinný výlet') {
    const fd=new FormData();fd.set('id',key);fd.set('title',caption);fd.set('photo',new Blob([bytes],{type:'image/jpeg'}),'foto.jpg');
    return fetch(h.url+'/api/photos',{method:'POST',headers:h.headers,body:fd});
  }
  assert.equal((await fetch(h.url+'/rodina')).status,200);
  assert.equal((await upload(id,jpg)).status,201);assert.equal((await upload(id,jpg)).status,201);assert.equal((await h.get('/api/photos')).length,1);
  assert.equal((await upload(randomUUID(),Buffer.from('<svg/>'))).status,400);
  assert.equal((await fetch(h.url+'/api/photos/'+id)).status,403);
  assert.deepEqual(Buffer.from(await (await fetch(h.url+'/api/photos/'+id,{headers:h.headers})).arrayBuffer()),jpg);
  const first=(await h.get('/api/bootstrap')).display;
  await h.restart();const photo=(await h.get('/api/bootstrap')).display;assert.equal(photo.id,id);assert.notEqual(photo.delivery,first.delivery);
  assert.equal((await h.get('/api/photo-status')).confirmedAt,null);
  await h.post('/api/photo-seen',first);assert.equal((await h.get('/api/photo-status')).confirmedAt,null);
  await h.post('/api/photo-seen',photo);assert.ok((await h.get('/api/photo-status')).confirmedAt);
  await upload(randomUUID(),jpg,'Neděle');assert.equal((await h.tool('show_photo',{which:'next'})).caption,'Rodinný výlet');
  await h.tool('show_photo',{which:'close'});await h.restart();assert.equal((await h.get('/api/bootstrap')).display,null);assert.equal((await h.get('/api/photos')).length,2);
});

test('shuffle covers the gallery before repeating and previous retraces the displayed photos', async t => {
  const h = await harness(t);
  const gallery = h.app.store.gallery;
  const show = which => h.tool('show_photo', {which});
  assert.equal((await show('slideshow')).ok, false);
  const add = title => gallery.add(randomUUID(), title, jpg, {display:false});
  add('Jaro'); add('Léto'); add('Podzim');
  const first = (await show('shuffle')).caption;
  add('Zima');
  const second = (await show('next')).caption;
  assert.equal((await show('previous')).caption, first);
  assert.equal((await show('next')).caption, second);
  const third = (await show('next')).caption;
  const fourth = (await show('next')).caption;
  assert.equal(new Set([first, second, third, fourth]).size, 4);
  assert.notEqual((await show('next')).caption, fourth);
  assert.equal((await show('latest')).caption, 'Zima');
  await show('close');
  assert.equal((await h.get('/api/bootstrap')).display, null);
});

test('photos without captions and legacy placeholders show no label, while real captions survive restart',async t=>{
  const h=await harness(t),gallery=h.app.store.gallery;
  for(const title of ['', 'Fotka od rodiny', 'Rodinná fotka', 'Na chatě']) {
    const id=randomUUID();gallery.add(id,title,jpg,{display:false});
    const result=await h.post('/api/photos/show',{id});assert.equal(result.status,200);
    assert.equal((await result.json()).title,title==='Na chatě' ? title : '');
  }
  await h.restart();
  assert.deepEqual((await h.get('/api/photos')).map(p=>p.title),['Na chatě','','','']);
  assert.equal((await h.get('/api/bootstrap')).display.title,'Na chatě');
});

test('slideshow advances independently of voice, pauses on a photo, and yields to other displays', async t => {
  const h = await harness(t);
  t.mock.timers.enable({apis:['setInterval']});
  const gallery = h.app.store.gallery;
  const show = which => h.app.tools.run('show_photo', {which});
  const add = title => gallery.add(randomUUID(), title, jpg, {display:false});
  add('První');
  assert.equal((await show('slideshow')).slideshow, true);
  t.mock.timers.tick(15000);
  assert.equal(gallery.current().title, 'První');
  add('Druhá');
  t.mock.timers.tick(15000);
  assert.equal(gallery.current().title, 'Druhá');
  assert.equal((await show('pause')).slideshow, false);
  t.mock.timers.tick(15000);
  assert.equal(gallery.current().title, 'Druhá');
  await show('slideshow'); await show('close');
  t.mock.timers.tick(15000);
  assert.equal(gallery.current(), null);
  await show('slideshow');
  await h.app.tools.run('show_card', {title:'Karta', body:'Zpráva', source:''});
  t.mock.timers.tick(15000);
  assert.equal((await h.get('/api/bootstrap')).display.kind, 'card');
  await show('slideshow');
  await h.app.tools.run('end_conversation', {});
  t.mock.timers.tick(15000);
  assert.equal((await h.get('/api/bootstrap')).display, null);
});

test('private Telegram pairing, morning in Prague, durable inbox, photos and outbound receipts',async t=>{
  const sends=[],updates=[];let outcome='ok',cursor=0;
  const h=await harness(t,async (url,req)=>{
    if(url.includes('/file/'))return new Response(jpg);
    const m=url.split('/').at(-1), payload=JSON.parse(req.body);
    if(m==='getMe')return Response.json({ok:true,result:{is_bot:true,username:'FamilyTestBot'}});
    if(m==='getUpdates'){cursor=payload.offset;return Response.json({ok:true,result:updates.filter(u=>u.update_id>=payload.offset)});}
    if(m==='getFile')return Response.json({ok:true,result:{file_path:'photos/file_01.jpg',file_size:jpg.length}});
    assert.equal(m,'sendMessage');sends.push(payload);
    if(outcome==='timeout')throw new Error('transport');
    return outcome==='ok' ? Response.json({ok:true,result:{chat:{id:42},message_id:sends.length}}) : Response.json({ok:false,error_code:403},{status:403});
  });
  const token='123456:abcdefghijklmnopqrstuvwxyz123456789';
  assert.equal((await h.post('/api/telegram/config',{token})).status,200);
  const {url}=await (await h.post('/api/telegram/pair',{})).json();
  const code=new URL(url).searchParams.get('start');assert.ok(code);
  const stamp=Date.parse('2026-10-24T19:00:00Z'), morning=Date.parse('2026-10-25T07:00:00Z');
  assert.equal(nextMorning(stamp),morning);assert.equal(nextMorning(Date.parse('2026-03-28T20:00:00Z')),Date.parse('2026-03-29T06:00:00Z'));
  const message=(i,text,id=42,type='private')=>({update_id:i,message:{message_id:i,text,from:{id,is_bot:false},chat:{id,type},date:stamp/1000}});
  updates.push(message(1,'/start '+code,99,'group'),message(2,'/start nope',100),message(3,'/start '+code),message(4,'nejsem Rodina',100),message(5,'/rano Přijedu později.'));
  const p=message(6,'');p.message.photo=[{width:16,height:16,file_id:'f'}];p.message.caption='Z nedělního výletu';updates.push(p);
  async function until(fn){for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,20));}assert.fail('poll did not finish');}
  await until(()=>cursor>=7);
  assert.equal(h.app.telegram.info().linked,true);assert.equal(h.app.telegram.info().pending,1);
  assert.equal((await h.get('/api/photos')).length,1);assert.ok(!JSON.stringify(await h.get('/api/status')).includes(token));
  const arrival=(await h.get('/api/bootstrap')).display;
  assert.equal(arrival.title,p.message.caption);assert.equal(arrival.slideshow,true);
  assert.equal((await h.tool('show_photo',{which:'latest'})).caption, p.message.caption);
  const albumPhoto = i => ({...message(i,''), message:{...message(i,'').message, media_group_id:'album', photo:p.message.photo, caption:'Album '+i}});
  const album = [albumPhoto(7), albumPhoto(8)];
  updates.push(...album, {...album[1],update_id:9});
  await until(()=>cursor>=10);
  const albumStart=(await h.get('/api/bootstrap')).display;
  assert.equal(albumStart.title,'Album 7');assert.equal(albumStart.slideshow,true);
  assert.equal(h.app.store.gallery.nextSlide().title,'Album 8');
  assert.equal(h.app.store.gallery.nextSlide().title,p.message.caption);
  assert.equal((await h.get('/api/photos')).length,3);
  await h.restart();assert.equal(h.app.telegram.info().linked,true);
  assert.equal((await h.get('/api/bootstrap')).display.id,arrival.id);
  assert.equal((await h.tool('show_photo',{which:'latest'})).caption,'Album 8');
  const tg=h.app.telegram;assert.equal(tg.claim(morning-1),null);const notice=tg.claim(morning);assert.equal(notice.body,'Přijedu později.');
  assert.equal(tg.claim(morning+500),null);assert.equal(tg.complete(notice.id,'wrong','spoken'),false);assert.equal(tg.complete(notice.id,notice.lease,'screen'),true);
  assert.equal(tg.claim(morning+700000),null);assert.equal((await h.tool('read_family_message',{})).message.body,notice.body);
  const prepare=message=>h.tool('compose_family_message',{action:'start',message});
  const forward=async()=>h.post('/api/family-draft/send',{revision:(await h.get('/api/bootstrap')).familyDraft.revision}).then(r=>r.json());
  await prepare('Počkám.');
  assert.equal((await forward('t1','Počkám.')).status,'accepted');assert.equal(sends.at(-1).chat_id,'42');assert.equal(sends.at(-1).text,'Vzkaz z domácího asistenta: Počkám.');
  await h.restart();await forward('t1','Počkám.');assert.equal(sends.length,1);
  const callback = await (await h.post('/api/help',{reason:'Prosím, zavolej mi.'})).json();
  assert.equal(callback.status,'accepted');
  assert.equal(callback.message,'Žádost o zavolání byla rodině odeslána.');
  await prepare('Zavolej.');outcome='timeout';assert.equal((await forward('t2','Zavolej.')).status,'unknown');
  outcome='reject';assert.equal((await h.tool('request_help',{reason:'Zavolej prosím.'})).status,'not_delivered');
  await h.post('/api/telegram/disconnect',{});await prepare('Pozdrav');assert.equal((await forward('t3','Pozdrav')).channel,null);
  await h.restart();assert.equal(h.app.telegram.info().configured,false);
});

test('the kiosk plays the assistant recording and acknowledges only after playback ends', async t => {
  const {familyInbox} = await import('../public/inbox.js');
  const started=Promise.withResolvers();
  let audio, claims=0, recordings=0, level=1, idle=false;
  const cards=[], receipts=[];
  const env={
    document:{hidden:false,addEventListener(){},removeEventListener(){}},location:{port:'4317'},
    fetch:async (url, req)=>{
      assert.equal(url,'/api/family/speech');
      assert.deepEqual(JSON.parse(req.body),{id:'m1',lease:'lease'}); recordings++;
      return new Response(new Blob(['audio'],{type:'audio/wav'}));
    },
    Audio:class {constructor(){audio=this;} async play(){this.onplaying();started.resolve();} pause(){}}
  };
  for (const [key,value] of Object.entries(env)) {
    const previous=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,configurable:true});
    t.after(()=>{if(previous)Object.defineProperty(globalThis,key,previous);else delete globalThis[key];});
  }
  const options={api:async(path,data)=>{
    if (path.endsWith('/claim')) {claims++;return {message:{id:'m1',lease:'lease',body:'Přijedu později.',posted:Date.now()}};}
    receipts.push(data.mode);return {ok:true};
  },getToken:()=>'',ready:()=>idle,volume:()=>level,present:c=>cards.push(c),speaking(){},standby(){}};
  let kiosk=familyInbox(options);
  try {
    await kiosk.check();assert.equal(claims,0);
    idle=true;const pending=kiosk.check();await started.promise;
    assert.equal(cards[0].body,'Přijedu později.');assert.deepEqual(receipts,[]);
    audio.onended();await pending;assert.deepEqual(receipts,['spoken']);
  } finally {kiosk.dispose();}
  level=0;kiosk=familyInbox(options);
  try {await kiosk.check();assert.equal(recordings,1);assert.deepEqual(receipts,['spoken','screen']);}
  finally {kiosk.dispose();}
});

test('family audio uses the claimed text and selected voice, and holds the wake mic only for playback', async t => {
  const jobs=[];
  const h=await harness(t,undefined,{synthesizeFamily:async(text,config)=>{
    jobs.push([text,config.voice]);return Buffer.alloc(48044);
  }});
  await h.app.store.update({provider:'openai',openaiKey:'test-only'});
  const tg=h.app.telegram;
  const now=Date.now(), body='Přijedu v 16:30.';
  tg.db.prepare('INSERT INTO family_inbox(id,body,posted,due,lease,until_ms) VALUES(?,?,?,?,?,?)')
    .run('id',body,now,now,'lease',now+600000);
  const play=(lease)=>h.post('/api/family/speech',{id:'id',lease,body:'jiný text'});
  assert.equal((await play('bad')).status,404);assert.equal(jobs.length,0);
  const r=await play('lease');assert.equal(r.headers.get('content-type'),'audio/wav');
  assert.deepEqual(jobs,[[body,'ash']]);assert.equal(h.app.wake.paused,true);
  assert.equal((await play('lease')).status,409);
  await h.post('/api/family/presented',{id:'id',lease:'lease',mode:'spoken'});
  await new Promise(resolve=>setTimeout(resolve,350));assert.equal(h.app.wake.paused,false);
  assert.equal((await play('lease')).status,404);
});

test('narration rejects a changed number, even when audio was generated', async () => {
  const {familySpeech}=await import('../lib/family-speech.mjs');
  let closed=false;
  const connect=()=>{
    const emit=event=>queueMicrotask(()=>socket.onmessage({data:JSON.stringify(event)}));
    const socket={close(){closed=true;},send(raw){
      const event=JSON.parse(raw);
      if(event.type==='session.update')return emit({type:'session.updated',session:event.session});
      assert.deepEqual(event.response.tools,[]);assert.equal(event.response.conversation,'none');
      emit({type:'response.output_audio.delta',delta:'AQA='});
      emit({type:'response.output_audio_transcript.done',transcript:'Rodina píše: Přijedu v 18:30.'});
      emit({type:'response.done',response:{status:'completed'}});
    }};
    emit({type:'session.created'});return socket;
  };
  await assert.rejects(familySpeech('Přijedu v 16:30.',{name:'Emil',voice:'ash',realtimeModel:'test'},'test',new AbortController().signal,connect),/neodpovídá/);
  assert.equal(closed,true);
});
