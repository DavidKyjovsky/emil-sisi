import test from 'node:test';
import assert from 'node:assert/strict';
import { assistantGuide, toolDefinitions } from '../lib/prompts.mjs';
import { activationHint, microphoneFailure } from '../public/core.js';

test('the operating guide covers every registered tool, with no removed or invented tools', () => {
  const documented = assistantGuide.split('\n').filter(line => line.startsWith('**Nástroje:**'))
    .flatMap(line => [...line.matchAll(/`([a-z_]+)`/g)].map(match => match[1]));
  assert.deepEqual([...new Set(documented)].sort(), toolDefinitions.map(tool => tool.name).sort(),
    'Update lib/assistant-guide.md with the changed tool workflow.');
});

test('unknown microphone permission never becomes an instruction to enable it', () => {
  const wake = {status:'listening', label:'Hej Emile / Hej Sisi'};
  for (const permission of ['unknown', 'prompt', 'granted']) {
    assert.equal(activationHint('openai', wake, permission), '');
  }
  assert.match(activationHint('openai', wake, 'denied'), /nepovolil mikrofon/);
  assert.match(microphoneFailure({name:'NotAllowedError'}), /nepovolil mikrofon/);
  assert.match(microphoneFailure({name:'NotFoundError'}), /není připojený/);
  assert.match(microphoneFailure({name:'NotReadableError'}), /nepodařilo spustit/);
});

test('the guide names exactly the tiles rendered on the current home screen', async () => {
  const {readFile}=await import('node:fs/promises');
  const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
  const visible=[...html.matchAll(/class="tile-heading">(.+)<\/span>/g)].map(([,heading])=>heading
    .replace(/<(span|svg)\b[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/\1>/g,'')
    .replace(/<[^>]+>/g,'').trim());
  const documented=assistantGuide.split('\n').filter(line=>line.startsWith('| ')&&!line.startsWith('| Dlaždice')&&!line.startsWith('| ---'))
    .map(line=>line.split('|')[1].trim());
  assert.equal(visible.length,8);
  assert.deepEqual(documented,visible,'Update the operating guide when a home tile is renamed or replaced.');
});

test('wake recovery directs the user to the face, not the removed conversation tile', () => {
  for(const status of ['starting','stopped','not_configured','error']) {
    const hint=activationHint('openai',{status},'granted');
    assert.match(hint,/dotykem obličeje/);
    assert.doesNotMatch(hint,/tlačítkem|Začít hovor/);
  }
});
