import test from 'node:test';
import assert from 'node:assert/strict';
import { WakeService } from '../lib/wake.mjs';
import { callbackAnswer } from '../public/core.js';

test('callback requires a separate, unambiguous yes', () => {
  for (const text of ['Ano.', 'ANO, prosím!']) assert.equal(callbackAnswer(text), true);
  for (const text of ['Ne.', 'Zruš to!', 'Ne, neposílej.']) assert.equal(callbackAnswer(text), false);
  for (const text of [undefined, '', 'jo', 'no', 'Opravdu mám rodině napsat, aby zavolala? Stačí říct ano.',
    'Ano, vlastně ne.', 'Já nevím', 'Ano, ale až zítra']) assert.equal(callbackAnswer(text), null);
});


test('only the current local confirmation can resolve, cancellation and pause disarm it', async () => {
  const wake = new WakeService(()=>{}, {});
  const commands = [];
  Object.assign(wake, {status:'listening', czech:true, process:{stdin:{writable:true, write:cmd=>commands.push(cmd)}}});
  const controller = new AbortController();
  const first = wake.listenForAnswer(controller.signal);
  const stale = wake.answer.id;
  controller.abort();
  assert.equal(await first,null);
  const second = wake.listenForAnswer(new AbortController().signal);
  const id = wake.answer.id;
  wake.answerReady({id});
  wake.heardAnswer({id:stale,text:'ano'});
  wake.heardAnswer({id,text:'ano ale až zítra'});
  assert.equal(wake.answer.id,id);
  wake.heardAnswer({id,text:'ano'});
  assert.equal(await second,true);
  assert.equal(wake.answer,null);
  const third = wake.listenForAnswer(new AbortController().signal);
  wake.pause(true,'live');
  assert.equal(await third,null);
  assert.equal(commands.at(-1),'pause\n');
  assert.equal(await wake.listenForAnswer(new AbortController().signal),null);
});
