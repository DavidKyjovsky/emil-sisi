import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../lib/config.mjs';
import { ToolRunner } from '../lib/tools.mjs';
import { Agent } from '../lib/agent.mjs';
import { assistantGuide } from '../lib/prompts.mjs';
import { publicURL, isPrivateAddress } from '../lib/browser.mjs';
import { WebScreen } from '../lib/web-screen.mjs';
import { webLookup } from '../lib/web-lookup.mjs';
import { OperationGate, OpeningQuestion, ReplyMicrophone, sceneDocument, safeHTTPS, spokenCzech, wantsWebHome } from '../public/core.js';

test('speech changes only the standalone Czech word jsem', () => {
  assert.equal(spokenCzech('„Jsem tady.“ Už jsem tu! JSEM. Nejsem, jsou, jsém, předjsem, jsemž.'),
    '„Sem tady.“ Už sem tu! SEM. Nejsem, jsou, jsém, předjsem, jsemž.');
});

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'eva-test-'));
  const store = await new Store(directory).init();
  t.after(async () => { store.close(); await rm(directory, { recursive: true, force: true }); });
  store.secrets = { openai: '', openrouter: '' };
  const events = [];
  const browser = { open: async url => ({ title: 'Example', text: 'Untrusted content', url }) };
  const tools = new ToolRunner(store, browser, (type, data) => events.push({ type, data }));
  return { directory, store, tools, events };
}

test('web lookup forwards only the public query and requires both an actual search and an attributed source', async () => {
  const store = { config:{provider:'openai', model:'example', aboutUser:'private profile'}, secrets:{openai:'test'}, memories:['private memory'] };
  const part = {type:'output_text',text:'Otevírá v devět.',annotations:[{type:'url_citation',title:'Muzeum',url:'https://example.com/hodiny'}]};
  const search = {type:'web_search_call',status:'completed'};
  const lookup = output => webLookup('Otevírací doba muzea',store,undefined,async (_url,req) => {
    const body = JSON.parse(req.body);
    assert.equal(body.input,'Otevírací doba muzea');assert.equal(body.store,false);
    assert.doesNotMatch(req.body,/private profile|private memory/);
    return Response.json({status:'completed',output});
  });
  const msg = {type:'message',content:[part]};
  assert.equal((await lookup([search,msg])).sources[0].url,'https://example.com/hodiny');
  await assert.rejects(lookup([msg]),/ověřit/);
  await assert.rejects(lookup([search,{type:'message',content:[{...part,annotations:[]}]}]),/ověřit/);
});

test('API keys persist privately and stay out of public configuration; invalid config is atomic', async t => {
  const { store, directory } = await fixture(t);
  await store.update({ name: 'Ema', openaiKey: 'test-secret-not-real', provider: 'openai' });
  assert.equal(store.publicConfig().hasOpenAIKey, true);
  assert.equal(JSON.stringify(store.publicConfig()).includes('test-secret'), false);
  assert.equal((await stat(join(directory, 'sisi.sqlite'))).mode & 0o777, 0o600);
  const restored = await new Store(directory).init();
  assert.equal(restored.secrets.openai, 'test-secret-not-real');
  assert.equal(restored.config.name, 'Ema');
  restored.close();
  await assert.rejects(store.update({ name: '', openaiKey: 'replacement' }));
  assert.equal(store.secrets.openai, 'test-secret-not-real');
  assert.equal(store.config.name, 'Ema');
  await store.update({ clearKeys: true }); assert.equal(store.publicConfig().hasOpenAIKey, false);
});

test('help is explicitly not delivered and repeated concurrent tool calls are deduplicated', async t => {
  const { store, tools, events } = await fixture(t);
  const results = await Promise.all([tools.run('request_help', { reason: 'Test' }, { callId: 'unique' }), tools.run('request_help', { reason: 'Test' }, { callId: 'unique' })]);
  assert.equal(store.helpRequests.length, 1);
  assert.equal(results[0].status, 'not_delivered'); assert.equal(results[0].ok, false);
  assert.equal(results[0].id, results[1].id);
  assert.equal(events.filter(e => e.type === 'help').length, 1);
});

test('tools reject unknown actions, invalid volume, unsafe sources and unrequested memory', async t => {
  const { tools, store } = await fixture(t);
  await assert.rejects(tools.run('shell', { command: 'anything' }));
  await assert.rejects(tools.run('set_volume', { level: 2 }));
  await assert.rejects(tools.run('show_card', { title: 'X', body: 'Y', source: 'javascript:alert(1)' }));
  await assert.rejects(tools.run('remember', { text: 'X', explicitly_requested: false }));
  assert.equal(store.memories.length, 0);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(tools.run('request_help', { reason: 'Test' }, { signal: controller.signal }));
  assert.equal(store.helpRequests.length, 0);
});

test('browser refuses localhost, private addresses, IPv6, credentials and non-HTTPS URLs', async () => {
  const privateResolver = async () => [{ address: '192.168.1.20' }];
  for (const url of ['http://example.com', 'https://localhost', 'https://127.0.0.1', 'https://[::1]', 'https://10.0.0.1', 'https://user:pass@example.com', 'file:///etc/passwd', 'https://example.com:4317']) await assert.rejects(publicURL(url));
  await assert.rejects(publicURL('https://example.com', privateResolver));
  assert.equal(await publicURL('https://example.com', async () => [{ address: '93.184.216.34' }]), 'https://example.com/');
  assert.equal(isPrivateAddress('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateAddress('169.254.169.254'), true);
  assert.equal(isPrivateAddress('192.0.43.8'), false);
  assert.equal(isPrivateAddress('192.0.0.3'), true);
  assert.equal(isPrivateAddress('192.0.2.3'), true);
});

test('home closes a failed visible page immediately and ignores a stale touch from the previous page', async () => {
  const events = [];
  const screen = new WebScreen((name,state) => events.push([name,state?.id]));
  await assert.rejects(screen.open('https://127.0.0.1/'));
  const first = screen.state.id;
  await assert.rejects(screen.open('https://127.0.0.2/'));
  assert.equal((await screen.home(first)).ok,false);
  assert.equal(screen.state.phase,'error');
  assert.equal((await screen.home(screen.state.id)).ok,true);
  assert.equal(screen.state,null);
  assert.deepEqual(events.at(-1),['web-screen',undefined]);
  assert.equal(wantsWebHome('Hej Sisi, zavři web, prosím.',true),true);
  assert.equal(wantsWebHome('Domů.',false),false);
  assert.equal(wantsWebHome('Jak se dostanu domů?',true),false);
});

test('display scenes disable scripts/network and unsafe source URLs are discarded', () => {
  const scene = sceneDocument('<script>fetch("https://example.com")</script>');
  assert.match(scene, /default-src 'none'/); assert.match(scene, /form-action 'none'/);
  assert.equal(safeHTTPS('javascript:alert(1)'), '');
  assert.equal(safeHTTPS('https://a:b@example.com'), '');
});

test('cancellation invalidates stale completions and aborts underlying request', () => {
  const gate = new OperationGate(); const first = gate.begin(); const second = gate.begin();
  assert.equal(first.signal.aborted, true); assert.equal(gate.current(first.version), false); assert.equal(gate.current(second.version), true);
  gate.cancel(); assert.equal(second.signal.aborted, true);
});

test('OpenAI tool roundtrip preserves tool output and returns actual final text', async t => {
  const { store, tools } = await fixture(t); await store.update({ provider: 'openai', openaiKey: 'test' });
  const requests = [];
  const fetcher = async (url, options) => {
    const body = JSON.parse(options.body); requests.push(body);
    assert.ok(body.instructions.includes(assistantGuide));
    return new Response(JSON.stringify(requests.length === 1 ? { output: [{ type: 'function_call', name: 'get_time', call_id: 'time1', arguments: '{}' }] } : { output: [{ type: 'message', content: [{ type: 'output_text', text: 'Ověřená odpověď.' }] }] }), { status: 200 });
  };
  const agent = new Agent(store, tools, fetcher);
  const answer = await agent.respond('test-session', 'Kolik je hodin?');
  assert.equal(answer.text, 'Ověřená odpověď.');
  assert.equal(requests.length, 2);
  assert.ok(requests[1].input.some(x => x.type === 'function_call_output' && x.call_id === 'time1'));
  assert.equal(requests[0].store, false);
  assert.equal(agent.histories.get('test-session').length, 2);
});

test('OpenRouter tool roundtrip returns tool failure without inventing delivery', async t => {
  const { store, tools } = await fixture(t); await store.update({ provider: 'openrouter', openrouterKey: 'test', model: 'test/model' });
  let calls = 0;
  const fetcher = async (url, options) => {
    const body = JSON.parse(options.body); calls++;
    assert.ok(body.messages[0].content.includes(assistantGuide));
    if (calls === 2) assert.match(body.messages.at(-1).content, /not_delivered/);
    return new Response(JSON.stringify({ choices: [{ message: calls === 1 ? { role: 'assistant', content: null, tool_calls: [{ id: 'help-test', type: 'function', function: { name: 'request_help', arguments: '{"reason":"test"}' } }] } : { role: 'assistant', content: 'Zpráva nebyla odeslána.' } }] }));
  };
  const answer = await new Agent(store, tools, fetcher).respond('test', 'Spoj mě se synem.');
  assert.equal(answer.text, 'Zpráva nebyla odeslána.'); assert.equal(store.helpRequests[0].status, 'not_delivered');
});

test('demo does not invent news or delivery; upstream errors do not enter history', async t => {
  const { store, tools } = await fixture(t); const agent = new Agent(store, tools);
  assert.match((await agent.respond('demo', 'Dobré zprávy')).text, /nevyhledávám skutečné zprávy/);
  assert.match((await agent.respond('demo', 'Zavolej synovi')).text, /nikomu se neodeslala/);
  await store.update({ provider: 'openai', openaiKey: 'test' });
  const failing = new Agent(store, tools, async () => new Response('{"error":"test"}', { status: 401 }));
  await assert.rejects(failing.respond('failed', 'Ahoj'), /401/);
  assert.equal(failing.histories.size, 0);
});

test('relative speech volume starts at the saved level, serializes increments and stops at 100 percent', async t => {
  const { tools, store } = await fixture(t);
  await tools.run('set_volume', {level:.75});
  const changes=await Promise.all([tools.run('adjust_volume',{direction:'louder'}),tools.run('adjust_volume',{direction:'louder'})]);
  assert.deepEqual(changes.map(x=>x.percent),[85,95]);
  assert.equal((await tools.run('adjust_volume',{direction:'louder'})).percent,100);
  assert.equal((await tools.run('adjust_volume',{direction:'quieter'})).percent,90);
  await assert.rejects(tools.run('adjust_volume',{direction:'unknown'}));
  assert.equal(store.config.volume,.9);
});

test('first question waits for continued speech and joins delayed transcripts in spoken order', () => {
  const question = new OpeningQuestion();
  question.start('one');
  question.stop('one');
  question.start('two');
  question.transcribe('one', 'Zopakujte.');
  assert.equal(question.take(), undefined);
  question.transcribe('two', 'V pátek přijedu.');
  assert.equal(question.take(), undefined);
  question.stop('two');
  assert.deepEqual(question.take(), { text: 'Zopakujte. V pátek přijedu.' });
  assert.equal(question.take(), undefined);
  question.start('noise');
  question.stop('noise');
  question.transcribe('noise', '…');
  assert.equal(question.take(), undefined);
  question.start('failed');
  question.transcribe('failed', undefined);
  question.stop('failed');
  assert.deepEqual(question.take(), { retry: true });
});

test('live microphone drops room audio through the greeting, playback drain and manual mute', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const track = { enabled: true };
  let ready = 0;
  const mic = new ReplyMicrophone({ getAudioTracks: () => [track] }, () => ready++);
  const spoken = { id: 'greeting', status: 'completed', output: [{content: [{type: 'output_audio'}]}] };
  assert.equal(track.enabled, false);
  mic.responseCreated(spoken.id);
  mic.setMuted(true);
  mic.setMuted(false);
  mic.responseDone(spoken); // Audio may arrive on the separate playback path later.
  t.mock.timers.tick(3000);
  assert.equal(track.enabled, false);
  mic.playbackStarted(spoken.id);
  mic.playbackEnded(spoken.id);
  t.mock.timers.tick(299);
  assert.equal(track.enabled, false);
  t.mock.timers.tick(1);
  assert.equal(track.enabled, true);
  assert.equal(ready, 1);
  mic.awaitReply();
  assert.equal(track.enabled, false);
  mic.responseCreated('next');
  mic.playbackStarted('next');
  mic.playbackEnded('next'); // A cleared buffer may be reported before cancellation.
  mic.setMuted(true);
  mic.responseDone({id:'next', status:'cancelled'});
  t.mock.timers.tick(500);
  assert.equal(track.enabled, false);
  mic.setMuted(false);
  assert.equal(track.enabled, true);
  mic.close();
  assert.equal(track.enabled, false);
});

test('tool follow-up, overlapping responses and teardown keep old timers from opening the microphone', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const track = { enabled: true };
  const mic = new ReplyMicrophone({ getAudioTracks: () => [track] }, () => {});
  mic.responseCreated('tool');
  mic.awaitReply();
  mic.responseDone({id:'tool', status:'completed', output:[{type:'function_call'}]});
  t.mock.timers.tick(1500);
  assert.equal(track.enabled, false);
  mic.responseCreated('follow-up');
  mic.playbackStarted('follow-up');
  mic.responseDone({id:'follow-up', status:'completed'});
  mic.responseCreated('another');
  mic.playbackEnded('follow-up');
  t.mock.timers.tick(500);
  assert.equal(track.enabled, false);
  mic.responseDone({id:'another', status:'cancelled'});
  t.mock.timers.tick(300);
  assert.equal(track.enabled, true);
  mic.awaitReply();
  mic.responseCreated('last');
  mic.responseDone({id:'last', status:'incomplete', output:[]});
  mic.close();
  t.mock.timers.tick(500);
  assert.equal(track.enabled, false);
});

test('a spoken tool acknowledgement drains before its follow-up can begin', async () => {
  const mic = new ReplyMicrophone({ getAudioTracks: () => [] }, () => {});
  mic.responseCreated('ack');
  mic.playbackStarted('ack');
  mic.awaitReply();
  mic.responseDone({id:'ack',status:'completed',output:[{type:'function_call'},{content:[{type:'output_audio'}]}]});
  let ready = false;
  const drained = mic.whenPlaybackEnds('ack').then(() => { ready = true; });
  await Promise.resolve();
  assert.equal(ready, false);
  mic.playbackEnded('ack');
  await drained;
  assert.equal(ready, true);
  mic.close();
});

test('both voices vary their own short greetings and reserve a returning greeting for a known 48-hour absence', async () => {
  const {chooseGreeting, greetings, sisiGreetings} = await import('../lib/greetings.mjs');
  const now = Date.UTC(2026,10,9), gap = 48 * 3600000;
  for (const [speaker, catalog] of [['Emil', greetings], ['Sisi', sisiGreetings]]) {
    const picks = Array.from({length:7}, (_,i) => chooseGreeting(speaker, null, null, now, {addressForm:'informal',random:() => (i+.5)/7}));
    assert.equal(new Set(picks.map(p => p.text)).size, 7);
    assert.ok(picks.every(p => catalog.includes(p) && p.id !== 'navrat' && !p.text.includes(speaker)));
    for (const {id} of catalog) {
      for (const random of [0,.5,.999]) assert.notEqual(chooseGreeting(speaker, id, now-gap+1, now, {random:() => random}).id, id);
    }
    assert.equal(chooseGreeting(speaker, 'tady', now-gap, now).id, 'navrat');
    assert.notEqual(chooseGreeting(speaker, 'navrat', now-gap, now).id, 'navrat');
  }
});

test('address preferences change both voices, survive restart, and all formal clips have reproducible definitions', async t => {
  const {chooseGreeting,formalRecordings,birthdayWishes} = await import('../lib/greetings.mjs');
  const {recordingCatalogue} = await import('../lib/recordings.mjs');
  const {store, tools, directory} = await fixture(t);
  await store.update({vocative:'Evo', memoryEnabled:false});
  const agent=new Agent(store, tools);
  for(const speaker of ['Emil','Sisi']) {
    assert.equal(store.history.nextGreeting(speaker).text, 'Dobrý den, Evo.');
    const seven=Array.from({length:7},(_,i)=>chooseGreeting(speaker,null,null,0,{random:()=>(i+.5)/7}));
    assert.equal(new Set(seven.map(p=>p.text)).size,7);
    assert.doesNotMatch(seven.map(p=>p.text).join(' '), /ahoj|\btebe\b|\btě\b|\bti\b|\bmáš\b/i);
    const clips=[...Object.values(formalRecordings[speaker]).map(p=>p.clip),birthdayWishes[speaker].id];
    for(const clip of clips) assert.ok(recordingCatalogue(store.config)['pozdrav-'+speaker.toLowerCase()+'-'+clip]?.text);
  }
  assert.match((await agent.respond('pref','Můžete mi tykat.')).text,/budu ti tykat/);
  await tools.run('select_profile',{profile:'sisi'});
  assert.equal(store.history.nextGreeting('Sisi').text,'Ahoj, Evo.');
  const reopened=await new Store(directory).init();
  try {assert.equal(reopened.config.addressForm,'informal');} finally {reopened.close();}
  await agent.respond('pref','Vykejte mi, prosím.');
  assert.equal(store.history.nextGreeting('Sisi').text,'Dobrý den, Evo.');
});
test('a birthday follows the Prague calendar and a completed wish is shared by both voices across reboots', async t => {
  const {store,directory}=await fixture(t);
  await store.update({birthDate:'1950-02-23',memoryEnabled:false});
  const at=s=>Date.parse(s);
  const before=at('2027-02-22T22:59:59Z'), birthday=before+1000;
  assert.equal(store.history.birthdayGreeting('Sisi',before),null);
  const greeting=store.history.birthdayGreeting('Sisi',birthday);
  assert.equal(greeting.day,'2027-02-23');
  assert.equal(store.history.birthdayGreeting('Emil',birthday).day,greeting.day);
  store.history.birthdayPlayed(greeting.day);store.history.birthdayPlayed(greeting.day);
  const reopened=await new Store(directory).init();
  try {
    assert.equal(reopened.history.birthdayGreeting('Emil',birthday),null);
    assert.equal(reopened.history.birthdayGreeting('Sisi',at('2028-02-23T11:00:00Z')).day,'2028-02-23');
    assert.equal(reopened.history.birthdayGreeting('Sisi',at('2028-02-23T23:00:00Z')),null);
  } finally {reopened.close();}
});

test('wake history survives restart, shares user contact across voices, ignores passive activity and forgets on request', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'sisi-wake-history-'));
  let store = await new Store(directory).init();
  t.after(async()=>{store.close();await rm(directory,{recursive:true,force:true});});
  const past = Date.now()-72*3600000, now=Date.now();
  store.history.record('Psaný dotaz','Sisi','first',past);
  store.history.record('Hlasová odpověď','Sisi','passive',now-60000);
  store.close();store=await new Store(directory).init();
  const returning=store.history.wake('Emil',true,now);
  assert.equal(returning.id,'navrat');
  store.history.wake('Sisi',false,now+46*3600000);
  assert.notEqual(store.history.wake('Emil',true,now+50*3600000).id,'navrat');
  store.history.record('Hlasový vstup','Emil','duplicate');
  store.history.record('Hlasový vstup','Emil','duplicate');
  assert.equal(store.history.recentInteractions().filter(x=>x.kind==='Hlasový vstup').length,1);
  store.history.clear();assert.deepEqual(store.history.recentInteractions(),[]);
  assert.notEqual(store.history.wake('Emil',true,now+100*3600000).id,'navrat');
});
