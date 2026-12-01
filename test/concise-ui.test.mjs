import test from 'node:test';import assert from 'node:assert/strict';import {instructions} from '../lib/prompts.mjs';import {conciseGuidance} from '../lib/guidance.mjs';import {profiles} from '../public/core.js';
test('both personalities get operational brevity even with old custom guidance; reading and required confirmations remain',()=>{
 for(const profile of Object.values(profiles)){
  const prompt=instructions({...profile,commonGuidance:'Odpovídej 1–3 větami.',emilPersonality:'Starší vlastní osobnost.',sisiPersonality:'Starší vlastní osobnost.'});
  assert.ok(prompt.includes(conciseGuidance));assert.ok(prompt.indexOf(conciseGuidance)>prompt.indexOf('Odpovídej 1–3 větami.'));
  assert.match(prompt,/bez mluveného úvodu/);assert.match(prompt,/předčítání či vyprávění/);assert.match(prompt,/další výslovné/);
 }
});
