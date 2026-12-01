import test from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import {mkdtemp,rm,readFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {Notebook} from '../lib/notebook.mjs';import {NotebookDeletion,deletionAnswer} from '../lib/notebook-delete.mjs';import {createApp} from '../server.mjs';import {HomeDisplay} from '../lib/home-display.mjs';import {profiles} from '../public/core.js';
function setup(t){const db=new DatabaseSync(':memory:');t.after(()=>db.close());const book=new Notebook(db);let now=0;const events=[];const d=new NotebookDeletion(book,(...e)=>events.push(e),()=>now);t.after(()=>d.cancel());const n=book.save({title:'Lampa',text:'Zelená lampa.',version:0}),other=book.save({title:'Jiná',text:'Ponechat.',version:0});return {book,d,n,other,events,advance:()=>now+=90001,request(){d.observe('voice/one','Smaž poznámku o lampě.');return d.begin(n.id,n.version,'voice/one');}};}
test('voice consent is a fresh affirmative after the question in the same conversation, for one unchanged note',t=>{
 const f=setup(t),q=f.request();assert.ok(f.book.read(f.n.id));
 assert.equal(f.d.confirm(f.n.id,1,'voice/one','ano').ok,false);
 assert.equal(f.d.ready(q.token,'other'),false);assert.equal(f.d.ready(q.token,'voice'),true);
 f.d.observe('voice/two','Ano, prosím.');assert.equal(f.d.confirm(f.other.id,1,'voice/two','Ano, prosím.').ok,false);
 assert.equal(f.d.confirm(f.n.id,1,'other/two','Ano, prosím.').ok,false);
 assert.equal(f.d.confirm(f.n.id,1,'voice/two','ano').ok,false);
 assert.equal(f.d.confirm(f.n.id,1,'voice/two','Ano, prosím.').ok,true);assert.equal(f.book.read(f.n.id),null);assert.ok(f.book.read(f.other.id));
 assert.equal(f.d.confirm(f.n.id,1,'voice/two','Ano, prosím.').ok,false);assert.ok(f.events.some(e=>e[0]==='notebook-delete-state'));
});
test('early, old, quoted, uncertain and unrelated yes, cancel, timeout and restart cannot delete',t=>{
 for(const phrase of ['Ano?','Asi ano.','Řekni ano.','Rodina řekl ano.','Ano, zavolej rodině.','Ne, nemaž ji.','Jaké je počasí?'])assert.notEqual(deletionAnswer(phrase),true,phrase);
 const f=setup(t);let q=f.request();f.d.observe('voice/two','ano');assert.equal(f.d.ready(q.token,'voice'),false);assert.equal(f.d.confirm(f.n.id,1,'voice/two','ano').ok,false);
 for(const phrase of ['ne','Ne, nemazat.','počasí','ano?']){q=f.request();f.d.ready(q.token,'voice');f.d.observe('voice/new',phrase);f.d.observe('voice/later','ano');assert.equal(f.d.confirm(f.n.id,1,'voice/later','ano').ok,false);}
 q=f.request();f.d.ready(q.token,'voice');f.advance();f.d.observe('voice/later','ano');assert.equal(f.d.confirm(f.n.id,1,'voice/later','ano').ok,false);
 q=f.request();f.d.ready(q.token,'voice');f.d.observe('voice/yes-one','ano');f.d.observe('voice/yes-later','ano');assert.equal(f.d.confirm(f.n.id,1,'voice/yes-later','ano').ok,false);
 const fresh=new NotebookDeletion(f.book);assert.equal(fresh.view(),null);assert.ok(f.book.read(f.n.id));
});
test('edited version, closed question and superseded token are rejected; touch can still confirm',t=>{
 const f=setup(t);let q=f.request();f.d.ready(q.token,'voice');f.book.save({...f.n,text:'Opravená'});f.d.observe('voice/two','ano');assert.throws(()=>f.d.confirm(f.n.id,1,'voice/two','ano'),/změnila/);assert.equal(f.d.view(),null);
 f.d.observe('voice/three','smaž ji');q=f.d.begin(f.n.id,2,'voice/three');f.d.cancel(q.token);assert.throws(()=>f.d.touch(q.token,f.n.id,2));assert.ok(f.book.read(f.n.id));
 q=f.d.begin(f.n.id,2,'voice/three');assert.equal(f.d.touch(q.token,f.n.id,2).ok,true);
});
async function appFixture(t,fetcher){const directory=await mkdtemp(join(tmpdir(),'sisi-voice-note-delete-'));const app=await createApp({directory,fetcher,autoPhone:false,autoDescribePhotos:false,browser:{close:async()=>{}}});const base=await app.listen(0);t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});const {token}=await(await fetch(base+'/api/bootstrap')).json();const post=(path,data)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json','X-Sisi-Token':token},body:JSON.stringify(data)}).then(async r=>({status:r.status,data:await r.json()}));app.tools.notebookDisplay=new HomeDisplay((type,p)=>queueMicrotask(()=>app.tools.notebookDisplay.receive(p.id,true)),50,'notebook-view');return {app,post};}
test('both live voices use actual user transcripts even with memory off; forged quote, same turn and ended sessions fail',async t=>{
 const {app,post}=await appFixture(t,async()=>new Response('v=0\r\n'));await app.store.update({provider:'openai',openaiKey:'test',memoryEnabled:false});
 for(const profile of ['emil','sisi']){
  await app.store.update(profiles[profile]);const owner=profile;await post('/api/realtime',{owner,sdp:'v=0\r\n'});const n=app.store.notebook.save({title:'Lampa',text:'Test',version:0});
  const say=(item,text,role='user')=>post('/api/voice-memory',{owner,item,role,text});const tool=(action,turn,callId)=>post('/api/tools',{owner,turn,callId,name:'notebook',args:{action,id:n.id,version:1,quote:'ano'}});
  await say('one','Smaž poznámku o lampě.');const request=(await tool('request_delete','one',owner+'-request')).data;assert.equal(request.needs_confirmation,true);
  assert.equal((await tool('confirm_delete','one',owner+'-same')).data.ok,false);
  await say('fake','ano','assistant');assert.equal((await tool('confirm_delete','fake',owner+'-fake')).data.ok,false);
  assert.equal((await post('/api/notebook/delete-ready',{owner,token:request.notebookConfirmation.token})).data.ok,true);
  await say('two','ano');assert.equal((await tool('confirm_delete','two',owner+'-yes')).data.ok,true);assert.equal(app.store.notebook.read(n.id),null);
  const second=app.store.notebook.save({title:'Další',text:'Test',version:0});await say('three','Smaž další poznámku.');await post('/api/tools',{owner,turn:'three',callId:owner+'-end',name:'notebook',args:{action:'request_delete',id:second.id,version:1}});await post('/api/realtime-end',{owner});assert.equal(app.tools.notebookDeletion.view(),null);assert.ok(app.store.notebook.read(second.id));
 }
});
test('both text providers return exact question and require a subsequent real turn, not model-supplied consent',async t=>{
 let note,mode='request_delete';const fetcher=async(url,options)=>{const body=JSON.parse(options.body);if(body.input?.some(x=>x.type==='function_call_output')||body.messages?.some(x=>x.role==='tool'))return Response.json(url.includes('openrouter')?{choices:[{message:{content:'Smazáno.'}}]}:{output:[{type:'message',content:[{type:'output_text',text:'Smazáno.'}]}]});const call={name:'notebook',arguments:JSON.stringify({action:mode,id:note.id,version:1})};return Response.json(url.includes('openrouter')?{choices:[{message:{tool_calls:[{id:'call-'+mode,type:'function',function:call}]}}]}:{output:[{type:'function_call',call_id:'call-'+mode,...call}]});};
 const {app,post}=await appFixture(t,fetcher);
 for(const provider of ['openai','openrouter']){
  app.tools.completed.clear();mode='request_delete';await app.store.update({provider,openaiKey:'test',openrouterKey:'test'});note=app.store.notebook.save({title:'Lampa',text:'Test',version:0});
  const result=await app.agent.respond(provider,'Smaž poznámku o lampě.');assert.match(result.text,/Opravdu smazat poznámku/);assert.ok(result.notebookConfirmation);assert.ok(app.store.notebook.read(note.id));
  await post('/api/notebook/delete-ready',{sessionId:provider,token:result.notebookConfirmation.token});
  mode='confirm_delete';
  // Inspect the tool result through a provider response that follows the executed function.
  let confirmed;
  const original=app.tools.run.bind(app.tools);app.tools.run=async(...args)=>{const r=await original(...args);if(args[1]?.action==='confirm_delete')confirmed=r;return r;};
  assert.equal((await app.agent.respond(provider,'ano')).text,'Smazáno.');assert.equal(confirmed.ok,true);assert.equal(app.store.notebook.read(note.id),null);app.tools.run=original;
 }
});

test('actual browser voice handler waits for completed audio playback before arming consent; clear/failure/text-only never arm',async t=>{
 const {runInNewContext}=await import('node:vm');const {ReplyMicrophone}=await import('../public/core.js');
 const {conversationTurnDetection}=await import('../public/core.js');
 const source=await readFile(new URL('../public/app.js',import.meta.url),'utf8');const start=source.indexOf('async function onVoiceEvent('),end=source.indexOf("\n$('photo-talk')",start);assert.ok(end>start);
 for(const mode of ['finished','cleared','failed','silent']){
  const calls=[],sent=[];const current={owner:'voice',inputTurn:'one',nextDeleteQuestion:{token:'confirmation',question:'Opravdu smazat poznámku?'},dc:{readyState:'open',send:x=>sent.push(JSON.parse(x))},stream:{getAudioTracks:()=>[{enabled:true}]}};
  current.mic=new ReplyMicrophone({getAudioTracks:()=>[{enabled:true}]},()=>{});t.after(()=>current.mic.close());
  const scope={live:current,conversationTurnDetection,draft:{awaitingConfirmation:false},$:()=>({open:true}),api:async(...x)=>{calls.push(x);return {ok:true};},saveVoiceTurn(){},setState(){},touchLive(){},stopEverything(){scope.live=null;current.mic.close();}};
  const event=runInNewContext(source.slice(start,end)+'\nonVoiceEvent',scope);
  await event({type:'response.created',response:{id:'question'}},current);
  if(mode!=='silent')await event({type:'output_audio_buffer.started',response_id:'question'},current);
  const output=mode==='silent'?[]:[{type:'message',role:'assistant',content:[{type:'audio',transcript:'Opravdu smazat poznámku?'}]}];
  const done=event({type:'response.done',response:{id:'question',status:mode==='failed'?'failed':'completed',output}},current);
  await Promise.resolve();assert.equal(calls.length,0);
  if(mode!=='failed'&&mode!=='silent')await event({type:mode==='cleared'?'output_audio_buffer.cleared':'output_audio_buffer.stopped',response_id:'question'},current);
  await done;
  assert.equal(calls.length,mode==='finished'?1:0,mode);if(calls.length)assert.equal(calls[0][0],'/api/notebook/delete-ready');
 }
});

test('notebook UI opens a voice confirmation, sends cancellation, and does not cancel a completed voice deletion again',async t=>{
 const {notebookScreen}=await import('../public/notebook.js');
 class Element {
  constructor(){this.children=[];this.events={};this.open=false;this.hidden=false;this.textContent='';}
  append(...xs){this.children.push(...xs);}replaceChildren(...xs){this.children=xs;}focus(){}
  addEventListener(name,fn){(this.events[name]||=[]).push(fn);}
  showModal(){this.open=true;}close(){this.open=false;queueMicrotask(()=>{for(const fn of this.events.close||[])fn();});}
 }
 const els=new Map(),element=id=>{if(!els.has(id))els.set(id,new Element());return els.get(id);};const sent=[];
 const old={document:globalThis.document,location:globalThis.location,requestAnimationFrame:globalThis.requestAnimationFrame};
 Object.assign(globalThis,{document:{hidden:false,getElementById:element,createElement:()=>new Element()},location:{port:'4317'},requestAnimationFrame:fn=>queueMicrotask(fn)});t.after(()=>{for(const [key,value] of Object.entries(old))if(value===undefined)delete globalThis[key];else globalThis[key]=value;});
 const note={id:'note',title:'Lampa',text:'Obsah',updated:'2026-11-30',version:3};let removed=false;
 const ui=notebookScreen({beforeOpen(){},voice:async()=>{},toast(){},api:async(path,data)=>{
  sent.push({path,data});if(path.startsWith('/api/notebook?'))return path.includes('id=')?{note:removed?null:note}:{entries:removed?[]:[note],total:removed?0:1,nextOffset:null};return {ok:true};
 }});
 await ui.setView({action:'delete',id:'display-1',noteId:'note',confirmation:'consent-1'});
 assert.equal(element('notebook-delete-dialog').open,true);assert.equal(element('notebook-delete-name').textContent,'Lampa');assert.equal(sent.find(x=>x.path==='/api/notebook/seen').data.displayed,true);
 element('notebook-delete-no').onclick();await new Promise(r=>setImmediate(r));assert.deepEqual(sent.filter(x=>x.path==='/api/notebook/delete-cancel').map(x=>x.data),[{token:'consent-1'}]);
 await ui.setView({action:'delete',id:'display-2',noteId:'note',confirmation:'consent-2'});removed=true;ui.deletionClosed();await new Promise(r=>setImmediate(r));assert.equal(element('notebook-delete-dialog').open,false);assert.equal(sent.filter(x=>x.path==='/api/notebook/delete-cancel').length,1);
});
