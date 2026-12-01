import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server.mjs';
import {Store} from '../lib/config.mjs';
import {Audiobooks} from '../lib/audiobooks.mjs';
import {Radio,parsePodcast,radioAudioURL,radioSeeds} from '../lib/radio.mjs';

const audio='https://dts.podtrac.com/redirect.mp3/croaod.cz/download/7a800421-5a3c-4ae4-961d-193d3aa400d5.mp3';
const rss=(items=[['one','Sat, 07 Nov 2026 07:00:00 GMT'],['two','Sat, 31 Oct 2026 07:00:00 GMT']])=>`<rss version="2.0"><channel><title>Meteor</title>${items.map(([id,date])=>`<item><guid>${id}</guid><title>O přírodě ${id} &amp; vědě</title><description><![CDATA[<p>Zajímavosti o <b>zvířatech</b>.</p>]]></description><pubDate>${date}</pubDate><enclosure type="audio/mpeg" url="${audio}"/></item>`).join('')}</channel></rss>`;
async function setup(t,fetcher=async()=>new Response(rss())){
  const directory=await mkdtemp(join(tmpdir(),'sisi-radio-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  async function open(){
    const store=await new Store(directory).init();
    store.books=new Audiobooks(store,fetcher);await store.books.init();
    store.radio=new Radio(store,fetcher);store.books.radio=store.radio;
    return {store,close:async()=>{await store.radio.close();await store.books.close();store.close();}};
  }
  return {open};
}

test('radio and books keep independent bookmarks after restart; newest episode does not reset an unfinished one',async t=>{
  let document=rss();let requests=0;
  const {open}=await setup(t,async()=>{requests++;return new Response(document);});
  let app=await open();let {books,radio}=app.store;
  assert.equal(books.resumeInfo(),null);
  const list=await radio.command('list','Meteor');
  assert.equal(list.episodes.length,2);
  assert.equal(list.episodes[0].description,'Zajímavosti o zvířatech .');
  const plan=(await radio.command('play','Meteor')).playback;
  assert.equal(plan.kind,'radio');assert.equal(plan.program,'Meteor');assert.equal(plan.streamUrl,audio);
  books.progress({...plan,seconds:72.4});
  const book=(await books.command('play','Babička')).playback;
  books.progress({...book,seconds:12});
  assert.equal(books.progress({...plan,seconds:80}).ok,false);
  assert.equal((await radio.command('play','Meteor')).playback.seconds,72.4);
  assert.equal(requests,1);
  await app.close();app=await open();({books,radio}=app.store);t.after(app.close);
  assert.equal(books.resumeInfo().id,plan.book);
  assert.equal((await radio.command('play','')).playback.seconds,72.4);
  assert.equal((await books.command('play','Babička')).playback.seconds,12);
  document=rss([['new','Thu, 12 Nov 2026 07:00:00 GMT'],['one','Sat, 07 Nov 2026 07:00:00 GMT']]);
  app.store.db.exec('UPDATE radio_feeds SET updated=0');
  assert.equal((await radio.command('play','Meteor')).playback.book,plan.book);
  const newest=(await radio.command('latest','Meteor')).playback;
  assert.notEqual(newest.book,plan.book);
  assert.equal(newest.seconds,0);
  assert.equal(books.progress({...newest,seconds:60,ended:true}).finished,true);
  assert.equal((await radio.command('play',newest.book)).ok,false);
  assert.equal((await radio.command('restart',newest.book)).playback.seconds,0);
  assert.equal((await books.command('download',newest.book)).ok,false);
});

test('stopping while Meteor loads preserves the previous playback lease and bookmark',async t=>{
  const refresh=Promise.withResolvers();
  const {open}=await setup(t,()=>refresh.promise);
  const app=await open();t.after(app.close);
  const {books,radio}=app.store;
  const plan=(await books.command('play','Babička')).playback;
  const controller=new AbortController();
  const loading=radio.command('play','Meteor',controller.signal);
  controller.abort();
  refresh.resolve(new Response(rss()));
  await assert.rejects(loading,{name:'AbortError'});
  assert.equal(books.progress({...plan,seconds:17}).ok,true);
  assert.equal(books.resumeInfo().id,plan.book);
});

test('removed episodes and failed refresh preserve bookmarks and existing offers',async t=>{
  let document=rss(),fail=false;
  const {open}=await setup(t,async()=>{if(fail)throw Error('offline');return new Response(document);});
  const app=await open();t.after(app.close);const {radio,books,db}=app.store;
  const plan=(await radio.command('play','Meteor')).playback;books.progress({...plan,seconds:42});
  fail=true;db.exec('UPDATE radio_feeds SET updated=0');
  await assert.rejects(radio.command('play',plan.book),/aktualizovat/);
  assert.equal(books.mark(plan.book).seconds,42);
  assert.equal(radio.episodes(radio.programs()[0].id).length,2);
  fail=false;document=rss([['different','Thu, 12 Nov 2026 07:00:00 GMT']]);
  await assert.rejects(radio.command('play',plan.book),/není v dostupné/);
  assert.equal(books.mark(plan.book).seconds,42);
  const current=(await radio.command('play','Meteor')).playback;
  assert.notEqual(current.book,plan.book);
});

test('RSS is parsed as data; only official feeds and media paths are accepted',async t=>{
  const {open}=await setup(t);const app=await open();t.after(app.close);
  for(const url of ['https://127.0.0.1/feed','https://api.mujrozhlas.cz.evil.test/rss/podcast/123.rss',radioSeeds[0].url+'?redirect=local'])
    await assert.rejects(app.store.radio.command('add',url),/oficiální/);
  assert.equal(radioAudioURL('https://croaod.cz/download/../../secret.mp3'),null);
  assert.equal(radioAudioURL('https://dts.podtrac.com/redirect.mp3/127.0.0.1/private.mp3'),null);
  assert.equal(radioAudioURL(audio),audio);
  await assert.rejects(parsePodcast('<!DOCTYPE rss [<!ENTITY external SYSTEM "file:///etc/passwd">]><rss><channel><title>&external;</title></channel></rss>'),/platnou/);
  await assert.rejects(parsePodcast('<rss>'),/platnou/);
  const injected=rss().replaceAll(audio,'https://127.0.0.1/private.mp3');
  app.store.radio.fetcher=async()=>new Response(injected);
  await assert.rejects(app.store.radio.command('list','Meteor'),/aktualizovat/);
  assert.equal(app.store.radio.episodes(app.store.radio.programs()[0].id).length,0);
});

test('text and Realtime use the same radio tool; HTTP resume survives a service restart',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'sisi-radio-http-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  let llmRequest;
  const fetcher=async(url,options)=>{
    if(url.startsWith('https://api.mujrozhlas.cz/'))return new Response(rss());
    if(url.endsWith('/responses')){
      llmRequest=JSON.parse(options.body);
      return Response.json({output:[{type:'function_call',name:'radio',arguments:JSON.stringify({action:'play',query:'Meteor'}),call_id:'radio-start'}]});
    }
    if(url.endsWith('/realtime/calls')){
      llmRequest=JSON.parse(options.body.get('session'));
      return new Response('v=0\r\ns=answer\r\n');
    }
    throw Error('Unexpected provider');
  };
  const start=async()=>{const app=await createApp({directory,fetcher,browser:{close:async()=>{}},autoDescribePhotos:false});return {app,url:await app.listen(0)};};
  let {app,url}=await start();await app.store.update({provider:'openai',openaiKey:'test-key'});
  const reply=await app.agent.respond('test','Emile, pusť mi Meteor.');
  assert.equal(reply.playback.kind,'radio');
  assert.ok(llmRequest.tools.some(t=>t.name==='radio'));
  app.store.books.progress({...reply.playback,seconds:18.2});
  await app.close();({app,url}=await start());t.after(()=>app.close());
  const bootstrap=await(await fetch(url+'/api/bootstrap')).json();assert.equal(bootstrap.lastBook.id,reply.playback.book);
  const headers={'Content-Type':'application/json','X-Sisi-Token':bootstrap.token};
  const resume=await(await fetch(url+'/api/tools',{method:'POST',headers,body:JSON.stringify({name:'radio',args:{action:'play',query:''},callId:'resume-after-restart'})})).json();
  assert.equal(resume.playback.seconds,18.2);
  const voice=await fetch(url+'/api/realtime',{method:'POST',headers,body:JSON.stringify({owner:'radio-test',sdp:'v=0',shortGreeting:true})});
  assert.equal(voice.status,200);
  assert.ok(llmRequest.tools.some(t=>t.name==='radio'));
  assert.match(llmRequest.instructions,/Každá kniha a každý rozhlasový díl/);
  const policy=(await fetch(url+'/')).headers.get('content-security-policy');assert.match(policy,/https:\/\/croaod.cz/);
});
