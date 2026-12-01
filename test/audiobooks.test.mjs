import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../lib/config.mjs';
import { Audiobooks } from '../lib/audiobooks.mjs';

async function library(t, fetcher) {
  const directory = await mkdtemp(join(tmpdir(), 'sisi-books-'));
  t.after(() => rm(directory,{recursive:true,force:true}));
  async function open() {
    const store = await new Store(directory).init();
    const books = new Audiobooks(store, fetcher);
    await books.init();
    return {store, books, close:async()=>{await books.close();store.close();}};
  }
  return {directory,open};
}

test('bookmarks survive restart, changing books and stale player updates across chapters', async t=>{
  const {open} = await library(t);
  let app = await open();
  const start = (await app.books.command('play','Babička')).playback;
  app.books.progress({...start,seconds:72.4});
  app.books.progress({...start,seconds:35});
  const other = (await app.books.command('play','České pohádky')).playback;
  assert.equal(app.books.progress({...start,seconds:200}).ok,false);
  app.books.progress({...other, seconds:15});
  await app.close();
  app = await open(); t.after(app.close);
  assert.equal((await app.books.command('play','')).playback.seconds,15);
  let plan = (await app.books.command('play','Babička')).playback;
  assert.equal(plan.seconds,72.4);
  const old = plan;
  for(let i=0;i<18;i++){
    const result = app.books.progress({...plan,ended:true,seconds:120});
    if(i<17) {plan=result.next;assert.equal(plan.chapter,i+1);assert.equal(plan.seconds,0);}
    else assert.equal(result.finished,true);
    assert.equal(app.books.progress({...old,seconds:123}).ok,false);
  }
  assert.equal((await app.books.command('play','')).ok,false);
  assert.equal((await app.books.command('restart','')).playback.chapter,0);
});

test('incomplete audio is discarded; simultaneous listening and downloading share a file and cached chapters work offline', async t=>{
  let calls=0, truncated=true;
  const bytes=Buffer.from('ID3 sample');
  const fetcher=async()=>{
    calls++;
    return new Response(truncated ? bytes.subarray(0,3) : bytes,{headers:{'content-type':'audio/mpeg','content-length':String(bytes.length)}});
  };
  const {directory,open}=await library(t,fetcher);
  const app=await open();t.after(app.close);
  const book=app.books.book('erben');
  await assert.rejects(app.books.chapter(book,0), /celá/);
  assert.deepEqual(await readdir(join(directory,'audioknihy')),[]);
  truncated=false;
  const [a,b]=await Promise.all([app.books.chapter(book,0),app.books.chapter(book,0)]);
  assert.equal(a,b);assert.equal(calls,2);
  await app.books.command('download','České pohádky');
  await Promise.all(app.books.jobs.values());
  assert.equal((await app.books.catalog()).find(b=>b.id==='erben').cached,10);
  const count=calls;
  app.books.fetcher=()=>{throw Error('Offline');};
  await app.books.chapter(book,9); assert.equal(calls,count);
});

test('a text request to continue in a new conversation receives the shared bookmark', async t=>{
  const {open}=await library(t);
  const app=await open();t.after(app.close);
  const {Agent}=await import('../lib/agent.mjs');
  const {ToolRunner}=await import('../lib/tools.mjs');
  const store=app.store;
  store.books=app.books;
  const agent=new Agent(store,new ToolRunner(store,null));
  const initial=await agent.respond('emil','Pusť mi Babičku');
  app.books.progress({...initial.playback,seconds:31.2});
  const result=await agent.respond('sisi','Pokračuj v knize.');
  assert.equal(result.playback.book,'babicka');
  assert.equal(result.playback.seconds,31.2);
});
