import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.mjs';
import { sampleText } from '../lib/elevenlabs.mjs';

test('existing settings survive migration; the same ElevenLabs sample is billed once then survives restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'sisi-eleven-'));
  const old = new DatabaseSync(join(directory, 'sisi.sqlite'));
  old.exec('CREATE TABLE device(id INTEGER PRIMARY KEY, state TEXT NOT NULL, openai TEXT, openrouter TEXT)');
  old.prepare('INSERT INTO device VALUES(1, ?, ?, ?)').run(JSON.stringify({config:{voice:'sage'}}), 'old-openai', '');
  old.close();
  const mp3 = Buffer.from('ID3test-audio');
  let upstream = 0, url, token;
  const fetcher = async (endpoint, options) => {
    upstream++;
    assert.equal(new URL(endpoint).hostname, 'api.elevenlabs.io');
    assert.equal(options.headers['xi-api-key'], 'eleven-test-key');
    assert.deepEqual(JSON.parse(options.body), {text:sampleText, model_id:'eleven_flash_v2_5', language_code:'cs'});
    await new Promise(resolve => setTimeout(resolve, 20));
    return new Response(mp3, {headers:{'Content-Type':'audio/mpeg'}});
  };
  let app;
  async function start() {
    app = await createApp({directory, fetcher});
    url = await app.listen(0);
    const bootstrap = await (await fetch(url + '/api/bootstrap')).json();
    token = bootstrap.token;
    assert.equal(bootstrap.config.voice, 'sage');
    assert.equal(bootstrap.config.hasOpenAIKey, true);
  }
  function post(path, data) {
    return fetch(url+path,{method:'POST',headers:{'Content-Type':'application/json','X-Sisi-Token':token},body:JSON.stringify(data)});
  }
  t.after(async () => { if(app) await app.close(); await rm(directory, {recursive:true,force:true}); });
  await start();
  const data = await (await fetch(url+'/api/elevenlabs/voices',{headers:{'X-Sisi-Token':token}})).json();
  assert.equal(data.voices.length, 3);
  assert.ok(data.voices.every(voice => !voice.cached));
  const id = data.voices[0].id;
  assert.equal((await post('/api/elevenlabs/sample',{voiceId:'invalid'})).status,400);
  const config = await (await post('/api/config',{elevenlabsKey:'eleven-test-key'})).json();
  assert.equal(config.hasElevenLabsKey,true);
  assert.ok(!JSON.stringify(config).includes('eleven-test-key'));
  const fetchSample = async () => {
    const r = await post('/api/elevenlabs/sample',{voiceId:id});
    assert.equal(r.status,200); assert.deepEqual(Buffer.from(await r.arrayBuffer()), mp3);
  };
  await Promise.all([fetchSample(),fetchSample()]);
  assert.equal(upstream,1);
  await app.close(); app=null;
  await start();
  assert.equal(app.store.publicConfig().hasElevenLabsKey,true);
  await post('/api/config',{clearElevenLabsKey:true});
  assert.equal(app.store.publicConfig().hasElevenLabsKey,false);
  assert.equal(app.store.publicConfig().hasOpenAIKey,true);
  await fetchSample();
  assert.equal((await post('/api/elevenlabs/sample',{voiceId:data.voices[1].id})).status,400);
  assert.equal(upstream,1);
});
