import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store } from '../lib/config.mjs';

test('first startup imports legacy settings exactly once and keeps a custom name', async t => {
  for (const oldName of ['Eva', 'Ema']) {
    const directory = await mkdtemp(join(tmpdir(), 'sisi-migration-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const legacy = { config: { name: oldName, volume: 0.42 }, memories: [{ text: 'Poznámka' }], helpRequests: [] };
    await writeFile(join(directory, 'state.json'), JSON.stringify(legacy));
    const first = await new Store(directory).init();
    assert.equal(first.config.name, oldName === 'Eva' ? 'Sisi' : 'Ema');
    assert.equal(first.config.volume, 0.42);
    assert.deepEqual(first.memories, legacy.memories);
    await first.update({ name: 'Sisi', volume: 0.6 });
    first.close();
    const next = await new Store(directory).init();
    assert.equal(next.config.name, 'Sisi');
    assert.equal(next.config.volume, 0.6);
    next.close();
  }
});

test('acknowledged settings and API keys survive SIGKILL, and forgotten keys stay forgotten', { timeout: 20000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'sisi-interruption-'));
  const fixture = join(directory, 'writer.mjs');
  const storeURL = new URL('../lib/config.mjs', import.meta.url).href;
  await writeFile(fixture, `
    import { Store } from ${JSON.stringify(storeURL)};
    const store = await new Store(process.argv[2]).init();
    await store.update({ openaiKey: 'synthetic-a', openrouterKey: 'synthetic-b', elevenlabsKey: 'synthetic-c', provider: 'openai', volume: 0.45, wakeEnabled: true });
    store.commit({ memories: [{text: 'test'}], helpRequests: [{status: 'not_delivered'}] });
    process.send('committed');
    setInterval(() => {}, 1000);
  `);
  const env = { ...process.env, OPENAI_API_KEY: '', OPENROUTER_API_KEY: '' };
  const child = fork(fixture, [directory], { env, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); await rm(directory, { recursive: true, force: true }); });
  const exit = once(child, 'exit');
  assert.deepEqual((await once(child, 'message'))[0], 'committed');
  child.kill('SIGKILL');
  assert.equal((await exit)[1], 'SIGKILL');
  const restarted = await new Store(directory).init();
  assert.deepEqual(restarted.secrets, { openai: 'synthetic-a', openrouter: 'synthetic-b', elevenlabs: 'synthetic-c' });
  assert.equal(restarted.config.volume, 0.45);
  assert.equal(restarted.config.wakeEnabled, true);
  assert.equal(restarted.helpRequests[0].status, 'not_delivered');
  assert.equal(restarted.memories[0].text, 'test');
  await restarted.update({ clearKeys: true, wakeEnabled: false });
  restarted.close();
  const final = await new Store(directory).init();
  assert.deepEqual(final.secrets, { openai: '', openrouter: '', elevenlabs: '' });
  assert.equal(final.config.wakeEnabled, false);
  final.close();
});

test('configured local detector starts on reboot and stays stopped after an explicit stop', { timeout: 10000 }, async t => {
  const { createApp } = await import('../server.mjs');
  const directory = await mkdtemp(join(tmpdir(), 'sisi-wake-'));
  const python = join(directory, 'test-detector');
  await writeFile(python, '#!/bin/sh\necho \'{"type":"ready","model":"Sisi"}\'\nexec cat >/dev/null\n', { mode: 0o700 });
  const previous = { WAKE_PYTHON: process.env.WAKE_PYTHON, WAKE_MODEL_PATH: process.env.WAKE_MODEL_PATH };
  process.env.WAKE_PYTHON = python; process.env.WAKE_MODEL_PATH = 'synthetic-model';
  let app;
  t.after(async () => {
    if (app) await app.close();
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
    await rm(directory, { recursive: true, force: true });
  });
  async function boot() {
    app = await createApp({ directory, fetcher: () => { throw new Error('Unexpected cloud access'); } });
    const url = await app.listen(0);
    const { token } = await (await fetch(url + '/api/bootstrap')).json();
    return action => fetch(url + '/api/wake', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sisi-Token': token }, body: JSON.stringify({ action }) });
  }
  const toggle = await boot();
  assert.equal(app.wake.process, null);
  assert.equal((await toggle('start')).status, 200);
  await app.close(); app = null;
  const toggleAgain = await boot();
  for (let i = 0; i < 100 && app.wake.getState().status === 'starting'; i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(app.wake.getState().status, 'listening');
  assert.equal((await toggleAgain('stop')).status, 200);
  await app.close(); app = null;
  await boot();
  assert.equal(app.wake.process, null);
});
