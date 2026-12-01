import { assistantGuide } from '../lib/prompts.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.mjs';

test('HTTP integration: local origin, token, demo, no-key voice and truthfully undelivered help', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'eva-server-'));
  const browser = { close: async () => {} };
  const app = await createApp({ directory, browser }); app.store.secrets = { openai: '', openrouter: '' };
  const url = await app.listen(0);
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  assert.equal((await fetch(url + '/api/health')).status, 200);
  const bootstrap = await (await fetch(url + '/api/bootstrap')).json();
  const headers = { 'Content-Type': 'application/json', 'X-Eva-Token': bootstrap.token };
  const post = (path, body, custom = headers) => fetch(url + path, { method: 'POST', headers: custom, body: JSON.stringify(body) });
  assert.equal((await post('/api/config', { name: 'Injected' }, { 'Content-Type': 'application/json' })).status, 403);
  assert.equal((await post('/api/config', { name: 'Injected' }, { ...headers, Origin: 'https://evil.example' })).status, 403);
  assert.equal((await fetch(url + '/api/status')).status, 403);
  assert.equal((await fetch(url + '/.env')).status, 404);
  const reply = await (await post('/api/chat', { text: 'Kolik je hodin?', sessionId: 'http-test' })).json();
  assert.equal(reply.demo, true); assert.match(reply.text, /Teď je/);
  const help = await (await post('/api/help', { reason: 'Integration test' })).json();
  assert.equal(help.status, 'not_delivered'); assert.equal(help.channel, null);
  const voice = await post('/api/realtime', { owner: 'test', sdp: 'v=0\r\n' });
  assert.equal(voice.status, 400); assert.match((await voice.json()).error, /API klíč/);
  const config = await (await post('/api/config', { openaiKey: 'not-a-real-key' })).json();
  assert.equal(config.hasOpenAIKey, true); assert.equal(JSON.stringify(config).includes('not-a-real-key'), false);
  const status = await (await fetch(url + '/api/status', { headers })).json();
  assert.equal(status.helpRequests.length, 1); assert.equal(status.helpRequests[0].status, 'not_delivered');
  const unknown = await post('/api/tools', { name: 'run_shell', args: {}, callId: 'evil' });
  assert.equal(unknown.status, 400);
  await post('/api/tools', { name: 'show_scene', args: { title: 'Test', html: '<p>Scéna</p>' }, callId: 'scene' });
  const scene = await fetch(url + '/scene');
  assert.equal(scene.status, 200);
  assert.match(scene.headers.get('content-security-policy'), /sandbox/);
  assert.match(scene.headers.get('content-security-policy'), /default-src 'none'/);
  assert.match(await scene.text(), /Scéna/);
});

test('Realtime handshake keeps key server-side, supplies shared tools and locks to one owner', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'eva-voice-'));
  const requests = [];
  const app = await createApp({ directory, browser: { close: async () => {} }, recordingOptions:{execute:async(command,args)=>{assert.equal(command,'espeak-ng');await writeFile(args[args.indexOf('-w')+1],Buffer.alloc(4096));}}, fetcher: async (url, request) => {
    requests.push({ url, session: JSON.parse(request.body.get('session')), sdp: request.body.get('sdp') });
    return new Response('v=0\r\ns=answer\r\n', { status: 200 });
  } });
  await app.store.update({ provider: 'openai', openaiKey: 'private-test-key' });
  const url = await app.listen(0);
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const bootstrap = await (await fetch(url + '/api/bootstrap')).json();
  const post = (path, body) => fetch(url + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Eva-Token': bootstrap.token }, body: JSON.stringify(body) });
  const first = await (await post('/api/realtime', { owner: 'first', sdp: 'v=0\r\n' })).json();
  assert.equal(first.sdp, 'v=0\r\ns=answer\r\n');
  assert.equal(JSON.stringify(first).includes('private-test-key'), false);
  assert.equal(requests[0].session.model, 'gpt-realtime-2.1');
  assert.ok(requests[0].session.instructions.includes(assistantGuide));
  assert.equal(requests[0].session.audio.input.turn_detection.type, 'server_vad');
  assert.equal(requests[0].session.audio.input.turn_detection.silence_duration_ms, 1800);
  assert.equal(requests[0].session.audio.input.turn_detection.create_response, false);
  assert.equal(requests[0].session.audio.input.turn_detection.interrupt_response, false);
  assert.deepEqual(requests[0].session.audio.output, {voice:'ash', speed:0.9});
  assert.ok(requests[0].session.tools.some(x => x.name === 'request_help'));
  assert.equal((await post('/api/realtime', { owner: 'second', sdp: 'v=0\r\n' })).status, 409);
  await post('/api/realtime-end', { owner: 'second' });
  assert.equal((await post('/api/realtime', { owner: 'second', sdp: 'v=0\r\n' })).status, 409);
  await post('/api/realtime-end', { owner: 'first' });
  await app.store.update({ name: 'Sisi', voice: 'sage' });
  const second = await post('/api/realtime', {owner:'second', sdp:'v=0\r\n', needsGreeting:true});
  assert.equal(second.status, 200);
  const {greeting} = await second.json();
  assert.equal(greeting.profile, 'sisi');
  assert.doesNotMatch(greeting.text, /jsem sisi/i);
  const clip = await fetch(url+'/pozdrav-sisi-'+(greeting.clip || greeting.id)+'.mp3');
  assert.equal(clip.status, 200);
  assert.equal(clip.headers.get('content-type'), 'audio/wav');
  assert.ok((await clip.arrayBuffer()).byteLength > 2000);
  assert.match(requests[0].session.instructions, /jedna nebo dvě krátké věty/);
  assert.match(requests[1].session.instructions, /všímavá k lidem/);
  assert.deepEqual(requests[1].session.audio.output, {voice:'sage', speed:1});
  await post('/api/realtime-end', {owner:'second'});
  await app.wake.emit('wake', {profile:'emil', source:'local-model'});
  const wake = {profile:'sisi', source:'local-model'};
  await app.wake.emit('wake', wake);
  assert.equal(wake.greeting.profile, 'sisi');
  assert.notEqual(wake.greeting.id, greeting.id);
  const afterWake = await post('/api/realtime', {owner:'woken', sdp:'v=0\r\n', needsGreeting:true, greetingProfile:'sisi'});
  assert.equal((await afterWake.json()).greeting, null);
  await post('/api/realtime-end',{owner:'woken'});
  const today = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Prague',year:'numeric',month:'2-digit',day:'2-digit'}).format();
  await app.store.update({birthDate:'1956'+today.slice(4),memoryEnabled:false});
  const birthdaySession = async owner => (await (await post('/api/realtime',{owner,sdp:'v=0\r\n',needsGreeting:true,greetingProfile:'sisi'})).json()).greeting;
  assert.equal((await birthdaySession('interrupted')).day,today);
  await post('/api/realtime-end',{owner:'interrupted'});
  assert.equal((await birthdaySession('heard')).day,today);
  assert.equal((await post('/api/birthday-played',{owner:'interrupted',day:today})).status,409);
  assert.equal((await post('/api/birthday-played',{owner:'heard',day:today})).status,200);
  await post('/api/realtime-end',{owner:'heard'});
  assert.equal(await birthdaySession('later'),null);
});

test('failed Realtime handshake releases the lease so a retry is possible', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'eva-voice-error-'));
  const app = await createApp({ directory, browser: { close: async () => {} }, recordingOptions:{execute:async(command,args)=>{assert.equal(command,'espeak-ng');await writeFile(args[args.indexOf('-w')+1],Buffer.alloc(4096));}}, fetcher: async () => new Response('upstream error', { status: 401 }) });
  await app.store.update({ provider: 'openai', openaiKey: 'private-test-key' });
  const url = await app.listen(0);
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const { token } = await (await fetch(url + '/api/bootstrap')).json();
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch(url + '/api/realtime', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Eva-Token': token }, body: JSON.stringify({ owner: 'test', sdp: 'v=0\r\n' }) });
    assert.equal(response.status, 502); assert.match((await response.json()).error, /401/);
  }
});

test('voice retries a connection timeout, but never replays a call after an ambiguous disconnect', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'sisi-voice-network-'));
  const outcomes = ['UND_ERR_CONNECT_TIMEOUT', 'ok', 'ECONNRESET', 'EAI_AGAIN', 'EAI_AGAIN', 'ok'];
  const app = await createApp({ directory, fetcher: async () => {
    const code = outcomes.shift();
    if (code === 'ok') return new Response('v=0\r\n');
    throw new TypeError('fetch failed', { cause: Object.assign(new Error(), { code }) });
  } });
  await app.store.update({ provider: 'openai', openaiKey: 'private-test-key' });
  const url = await app.listen(0);
  t.after(async () => { await app.close(); await rm(directory, { recursive:true, force:true }); });
  const { token } = await (await fetch(url+'/api/bootstrap')).json();
  const post = (path, body) => fetch(url+path, { method:'POST', headers:{'Content-Type':'application/json','X-Eva-Token':token}, body:JSON.stringify(body) });
  const start = () => post('/api/realtime',{ owner:'test', sdp:'v=0\r\n' });
  assert.equal((await start()).status, 200);
  await post('/api/realtime-end',{owner:'test'});
  for (let i=0;i<2;i++) {
    const response = await start();
    assert.equal(response.status,503);
    assert.match((await response.json()).error,/zkuste znovu oslovit/);
  }
  assert.equal((await start()).status,200);
  assert.equal(outcomes.length,0);
});

test('an explicit request during a live conversation reserves the phone before the microphone handoff', async t => {
  const directory = await mkdtemp(join(tmpdir(),'sisi-phone-handoff-'));
  const browser = {close: async () => {}};
  const app = await createApp({directory,browser,managementHost:'',autoDescribePhotos:false,
    fetcher: async () => new Response('v=0\r\n')});
  t.after(async () => {await app.close();await rm(directory,{recursive:true,force:true});});
  await app.store.update({provider:'openai',openaiKey:'synthetic'});
  const url = await app.listen(0);
  const bootstrap = () => fetch(url+'/api/bootstrap').then(response => response.json());
  const {token} = await bootstrap();
  const post = (path,body) => fetch(url+path,{method:'POST',headers:{'Content-Type':'application/json','X-Sisi-Token':token},body:JSON.stringify(body)});
  assert.equal((await post('/api/phone-settings',{line:'123456',password:'sample',david:'+420777000000'})).status,200);
  assert.equal((await post('/api/realtime',{owner:'session-a',sdp:'v=0'})).status,200);
  assert.equal((await post('/api/phone-start',{owner:'session-b',text:'Zavolej rodině.'})).status,409);
  for (const text of ['Nevolej rodině.','„Zavolej rodině.“','Požádej rodinu, ať mi zavolá.']) {
    assert.equal((await post('/api/phone-start',{owner:'session-a',text})).status,400);
  }
  assert.equal((await post('/api/phone-start',{owner:'session-a',text:'Zavolej druhému kontaktu.'})).status,409);
  const accepted = await post('/api/phone-start',{owner:'session-a',text:'Hej, Emile, zavolej prosím prvnímu kontaktu.'});
  assert.equal(accepted.status,200);
  const {phoneCall} = await bootstrap();
  assert.equal(phoneCall.status,'preparing');
  assert.equal(phoneCall.contact,'První kontakt');
  assert.equal((await post('/api/phone-ready',{id:phoneCall.id})).status,409);
  assert.equal((await post('/api/realtime',{owner:'session-b',sdp:'v=0'})).status,409);
  await post('/api/realtime-end',{owner:'session-a'});
  // End before calling ready so neither native audio nor the real operator is used.
  assert.equal((await (await post('/api/phone-end',{id:phoneCall.id})).json()).ok,true);
  assert.equal((await bootstrap()).phoneCall,null);
});
