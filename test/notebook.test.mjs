import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {Store} from '../lib/config.mjs';import {createApp} from '../server.mjs';import {Agent} from '../lib/agent.mjs';import {HomeDisplay} from '../lib/home-display.mjs';import {profiles} from '../public/core.js';
const note={title:'Lampa v Ikee',text:'Líbila se mi lampa. Chci se na ni zajet podívat.',version:0};
async function fixture(t){const directory=await mkdtemp(join(tmpdir(),'sisi-notebook-'));let store=await new Store(directory).init();t.after(async()=>{store.close();await rm(directory,{recursive:true,force:true});});return {get store(){return store;},async restart(){store.close();store=await new Store(directory).init();}};}
test('notebook survives restart and history deletion, preserves edits, and rejects stale versions',async t=>{
 const f=await fixture(t);const first=f.store.notebook.save(note,'call-one');
 assert.equal(f.store.notebook.save(note,'call-one').id,first.id);assert.equal(f.store.notebook.list().total,1);
 await f.store.update({memoryEnabled:false});f.store.history.clear();await f.restart();assert.equal(f.store.notebook.read(first.id).text,note.text);
 const edited=f.store.notebook.save({...first,text:note.text+' Je zelená.'});assert.equal(edited.version,2);
 assert.throws(()=>f.store.notebook.save({...first,text:'Ztracená změna'}),/mezitím/);
 assert.equal(f.store.db.prepare('SELECT text FROM notebook_versions WHERE note=?').get(first.id).text,note.text);
 f.store.notebook.archive(first.id,edited.version);assert.equal(f.store.notebook.list().total,0);assert.equal(f.store.notebook.list({archived:true}).total,1);
 const restored=f.store.notebook.archive(first.id,3,false);assert.equal(restored.version,4);assert.equal(f.store.notebook.list().total,1);
 assert.throws(()=>f.store.notebook.save({...note,text:''}));assert.throws(()=>f.store.notebook.focus({mode:'edit',id:'missing'}));
});
test('Czech search, stable pagination, selection and private request ids',async t=>{
 const {store}=await fixture(t);const n=store.notebook.save({...note,text:'Žába u lampy.'},'private-key');
 for(let i=0;i<42;i++)store.notebook.save({...note,title:'Poznámka '+i,text:'Jiný obsah.'});
 const first=store.notebook.list();assert.equal(first.total,43);assert.equal(first.entries.length,40);assert.equal(first.nextOffset,40);assert.equal(store.notebook.list({offset:40}).entries.length,3);
 assert.deepEqual(store.notebook.list({query:'ZABA lampa'}).entries.map(x=>x.id),[n.id]);assert.equal('request_key' in n,false);
 store.notebook.focus({mode:'edit',id:n.id});assert.equal(store.notebook.context().note.id,n.id);store.notebook.focus({mode:'browse'});assert.equal(store.notebook.context().note,null);
 assert.throws(()=>store.notebook.list({offset:-1}));
});
test('tool saves even if screen is absent; no message, calendar or medicine side effects',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'sisi-notebook-api-'));let outbound=0;
 const app=await createApp({directory,autoPhone:false,autoDescribePhotos:false,fetcher:async()=>{outbound++;throw Error('No external calls');},browser:{close:async()=>{}}});
 t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
 app.tools.notebookDisplay=new HomeDisplay(()=>{},5,'notebook-view');
 const calendar=app.store.db.prepare('SELECT * FROM calendar_entries').all(),draft=app.tools.draft.view();
 const result=await app.tools.run('notebook',{action:'save',...note},{callId:'saved-once'});assert.equal(result.ok,true);assert.equal(result.displayed,false);
 assert.equal((await app.tools.run('notebook',{action:'save',...note},{callId:'saved-once'})).note.id,result.note.id);
 assert.deepEqual(app.store.db.prepare('SELECT * FROM calendar_entries').all(),calendar);assert.deepEqual(app.tools.draft.view(),draft);assert.equal(outbound,0);
 const origin=await app.listen(0);assert.equal((await fetch(origin+'/api/notebook')).status,403);const {token}=await(await fetch(origin+'/api/bootstrap')).json();
 const headers={'X-Sisi-Token':token,'Content-Type':'application/json'};
 const listing=await(await fetch(origin+'/api/notebook?query=Ikee',{headers})).json();assert.equal(listing.total,1);
 const selected=await(await fetch(origin+'/api/notebook/focus',{method:'POST',headers,body:JSON.stringify({mode:'read',id:result.note.id})})).json();assert.equal(selected.note.id,result.note.id);
 const events=[];app.tools.notebookDisplay=new HomeDisplay((type,p)=>{events.push(type);queueMicrotask(()=>app.tools.notebookDisplay.receive(p.id,true));},50,'notebook-view');
 assert.equal((await app.tools.run('notebook',{action:'show',id:result.note.id})).displayed,true);assert.deepEqual(events,['notebook-view']);
});
test('both text providers and both live voices receive notebook context and tool with the shared guide',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'sisi-notebook-prompts-'));const captures=[];
 const fetcher=async(url,options)=>{if(url.includes('/realtime')){captures.push(JSON.parse(options.body.get('session')));return new Response('v=0\r\n');}const body=JSON.parse(options.body);captures.push(body);return new Response(JSON.stringify(url.includes('openrouter')?{choices:[{message:{content:'Ano.'}}]}:{output:[{type:'message',content:[{type:'output_text',text:'Ano.'}]}]}),{headers:{'Content-Type':'application/json'}});};
 const app=await createApp({directory,autoPhone:false,autoDescribePhotos:false,fetcher,browser:{close:async()=>{}}});t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
 const n=app.store.notebook.save(note);app.store.notebook.focus({mode:'edit',id:n.id});
 for(const provider of ['openai','openrouter']){await app.store.update({provider,openaiKey:'test',openrouterKey:'test'});await new Agent(app.store,app.tools,fetcher).respond('session-'+provider,'Co je v mé poznámce?');}
 const origin=await app.listen(0),{token}=await(await fetch(origin+'/api/bootstrap')).json();const post=(path,data)=>fetch(origin+path,{method:'POST',headers:{'X-Sisi-Token':token,'Content-Type':'application/json'},body:JSON.stringify(data)});
 for(const profile of ['sisi','emil']){await app.store.update({...profiles[profile],provider:'openai'});assert.equal((await post('/api/realtime',{owner:profile,sdp:'v=0\r\n'})).status,200);await post('/api/realtime-end',{owner:profile});}
 assert.equal(captures.length,4);
 for(const capture of captures){const prompt=capture.instructions||capture.messages?.[0].content;assert.match(prompt,/Lampa v Ikee/);assert.match(prompt,/ZÁPISNÍK NA ZAČÁTKU/);assert.match(prompt,/Napiš rodině/);assert.ok(capture.tools.some(t=>(t.name||t.function?.name)==='notebook'));}
});

test('touch deletion removes only the confirmed version and its revisions, never other notes or calendar',async t=>{
 const f=await fixture(t);const n=f.store.notebook.save(note);const other=f.store.notebook.save({...note,title:'Ponechat'});
 const edit=f.store.notebook.save({...n,text:'Opravená poznámka'});f.store.notebook.focus({mode:'read',id:n.id});
 assert.throws(()=>f.store.notebook.remove(n.id,n.version),/mezitím/);assert.equal(f.store.notebook.read(n.id).version,edit.version);
 assert.equal(f.store.notebook.remove(n.id,edit.version).ok,true);assert.equal(f.store.notebook.read(n.id),null);assert.ok(f.store.notebook.read(other.id));
 assert.equal(f.store.db.prepare('SELECT count(*) AS n FROM notebook_versions WHERE note=?').get(n.id).n,0);assert.equal(f.store.notebook.context().mode,'browse');
 await f.restart();assert.equal(f.store.notebook.read(n.id),null);assert.equal(f.store.notebook.list().total,1);
});
test('deletion API needs a local authenticated explicit confirmation and rejects stale edits',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'sisi-notebook-delete-'));const app=await createApp({directory,managementHost:'127.0.0.1:4320',autoPhone:false,autoDescribePhotos:false,browser:{close:async()=>{}}});
 t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});const origin=await app.listen(0);
 const n=app.store.notebook.save(note),other=app.store.notebook.save({...note,title:'Jiná'}),calendar=app.store.db.prepare('SELECT * FROM calendar_entries').all();
 const {token}=await(await fetch(origin+'/api/bootstrap')).json();const post=(data,headers={})=>fetch(origin+'/api/notebook/delete',{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
 const args={id:n.id,version:n.version,confirmed:true};assert.equal((await post(args)).status,403);
 assert.equal((await post({...args,confirmed:false},{'X-Sisi-Token':token})).status,400);assert.ok(app.store.notebook.read(n.id));
 assert.equal((await post({...args,version:99},{'X-Sisi-Token':token})).status,400);assert.ok(app.store.notebook.read(n.id));
 const http=await import('node:http');const remote=(path,data,auth)=>new Promise(resolve=>{const req=http.request(origin+path,{method:data?'POST':'GET',headers:{Host:'127.0.0.1:4320','Content-Type':'application/json',...(auth?{'X-Sisi-Token':auth}:{})}},res=>{let body='';res.on('data',x=>body+=x);res.on('end',()=>resolve({status:res.statusCode,data:JSON.parse(body)}));});req.end(data?JSON.stringify(data):undefined);});
 const admin=(await remote('/api/bootstrap')).data;assert.equal((await remote('/api/notebook/delete',args,admin.token)).status,403);
 assert.equal((await post(args,{'X-Sisi-Token':token})).status,200);assert.equal(app.store.notebook.read(n.id),null);assert.ok(app.store.notebook.read(other.id));assert.deepEqual(app.store.db.prepare('SELECT * FROM calendar_entries').all(),calendar);
});
