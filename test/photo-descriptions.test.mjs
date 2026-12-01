import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {Store} from '../lib/config.mjs';
import {PhotoDescriptions,describePhoto} from '../lib/photo-descriptions.mjs';
import {ToolRunner} from '../lib/tools.mjs';
const jpeg=await readFile(new URL('./fixtures/tiny.jpg',import.meta.url));
const result=(description='Zelená žába sedí na listu.',tags=['žába','obojživelník','list'])=>Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({description,tags})}]}]});
async function fixture(t,fetcher,options={}) {
  const directory=await mkdtemp('/tmp/sisi-photo-description-');
  let store=await new Store(directory).init();
  await store.update({provider:'openai',openaiKey:'synthetic-test-key',aboutUser:'PRIVATE FAMILY BACKGROUND'});
  let worker=new PhotoDescriptions(store,{fetcher,...options});
  t.after(async()=>{await worker.stop();store.close();await rm(directory,{recursive:true,force:true});});
  return {get store(){return store;},get worker(){return worker;},add:(title='')=>{const id=randomUUID();store.gallery.add(id,title,jpeg,{display:false});return id;},
    restart:async()=>{await worker.stop();store.close();store=await new Store(directory).init();worker=new PhotoDescriptions(store,{fetcher,...options});}};
}
test('vision indexes uncaptioned photos without showing or renaming them; cached image descriptions survive restart',async t=>{
  const requests=[];
  const h=await fixture(t,async(url,req)=>{requests.push(JSON.parse(req.body));return result();});
  const id=h.add(),duplicate=h.add('Rodinný původní komentář');
  assert.equal(h.store.gallery.search({query:'žába'}).total,0);
  await Promise.all([h.worker.runOne(),h.worker.runOne()]);
  assert.equal(requests.length,1);assert.equal(h.store.gallery.current(),null);
  await h.worker.runOne();assert.equal(requests.length,1,'identical image is reused');
  const body=requests[0];assert.equal(body.store,false);assert.equal(body.tools,undefined);
  assert.equal(body.input[0].content[1].image_url,'data:image/jpeg;base64,'+jpeg.toString('base64'));
  assert.doesNotMatch(JSON.stringify(body),/PRIVATE FAMILY BACKGROUND|Rodinný původní komentář|synthetic-test-key/);
  assert.equal(h.store.gallery.list().find(p=>p.id===id).title,'');
  assert.equal(h.store.gallery.list().find(p=>p.id===duplicate).title,'Rodinný původní komentář');
  assert.equal(h.store.history.recent().length,0);
  const events=[],tools=new ToolRunner(h.store,{},(type,data)=>events.push({type,data}));
  const found=await tools.run('search_photos',{query:'žábou',period:'all',from:'',to:''});
  assert.equal(found.total,2);assert.equal(found.automaticDescription.source,'automatic');
  await tools.run('show_photo',{which:'next'});assert.equal(events.at(-1).data.id,id);assert.equal(events.at(-1).data.title,'');
  await h.restart();assert.equal(await h.worker.runOne(),false);assert.equal(requests.length,1);
  assert.equal(h.store.gallery.search({query:'obojživelník'}).total,2);
  assert.deepEqual(h.store.gallery.descriptionCoverage(),{total:2,ready:2,failed:0,pending:0});
});
test('missing keys, disabled indexing and a conversation defer work without consuming attempts',async t=>{
  let calls=0,idle=false;
  const h=await fixture(t,async()=>{calls++;return result();},{idle:()=>idle});h.add();
  assert.equal(await h.worker.runOne(),false);idle=true;
  await h.store.update({photoDescriptionsEnabled:false});assert.equal(await h.worker.runOne(),false);
  await h.store.update({photoDescriptionsEnabled:true,clearKeys:true});assert.equal(await h.worker.runOne(),false);
  assert.equal(calls,0);assert.equal(h.worker.status().pending,1);
  await h.store.update({openaiKey:'synthetic-test-key'});await h.worker.runOne();assert.equal(calls,1);
});
test('outages persist a backoff, invalid outputs stay out of search, and retries are bounded',async t=>{
  let now=Date.now(),calls=0;
  const h=await fixture(t,async()=>{calls++;throw Error('secret response body');},{now:()=>now});h.add();
  await h.worker.runOne();assert.equal(calls,1);await h.restart();assert.equal(await h.worker.runOne(),false);
  assert.equal(calls,1);assert.equal(h.store.db.prepare('SELECT error FROM photo_descriptions').get().error,'connection');
  now+=61000;await h.worker.runOne();now+=301000;await h.worker.runOne();
  assert.equal(calls,3);assert.equal(h.worker.status().failed,1);now+=3600000;assert.equal(await h.worker.runOne(),false);
  assert.equal(h.store.gallery.search({query:'žába'}).total,0);
  h.worker.retry();h.worker.fetcher=async()=>result();await h.worker.runOne();assert.equal(h.worker.status().ready,1);
  for(const response of [Response.json({status:'incomplete',output:[]}),result('', ['žába']),result('x'.repeat(601)),Response.json({status:'completed',output:[{type:'message',content:[{type:'refusal',refusal:'no'}]}]})]) {
    await assert.rejects(describePhoto(jpeg,'synthetic',{fetcher:async()=>response}));
  }
});
test('shutdown interrupts an in-flight description and restarting waits before retrying it',async t=>{
  let started,now=Date.now();const ready=new Promise(resolve=>started=resolve);
  const h=await fixture(t,async(url,{signal})=>new Promise((resolve,reject)=>{signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true});started();}),{now:()=>now});h.add();
  const running=h.worker.runOne();await ready;await h.worker.stop();await running;
  assert.equal(h.store.db.prepare('SELECT status FROM photo_descriptions').get().status,'pending');
  await h.restart();assert.equal(await h.worker.runOne(),false);
  now+=61000;h.worker.fetcher=async()=>result();await h.worker.runOne();assert.equal(h.worker.status().ready,1);
});
