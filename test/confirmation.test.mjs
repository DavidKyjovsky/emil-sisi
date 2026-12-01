import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {WakeService} from '../lib/wake.mjs';
import {listenForCallback} from '../public/callback-confirmation.js';
import {OpeningQuestion,ReplyMicrophone,conversationTurnDetection,conversationTurns,confirmationTurns} from '../public/core.js';

function detector(t) {
  const wake=new WakeService(()=>{},{}), commands=[];
  Object.assign(wake,{status:'listening',czech:true,process:{stdin:{writable:true,write:s=>commands.push(s)},kill(){}}});
  t.after(()=>wake.stop());
  return {wake,commands};
}
test('confirmation becomes ready only after the actual audio consumer acknowledges it',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {wake}=detector(t);let ready=0,unclear=0;
  const answer=wake.listenForAnswer(new AbortController().signal,{onReady:()=>ready++,onUnclear:()=>unclear++});const id=wake.answer.id;
  wake.heardAnswer({id,text:'ano'});assert.equal(wake.answer.ready,false);
  wake.answerReady({id:'stale'});assert.equal(ready,0);
  t.mock.timers.tick(4900);wake.answerReady({id});wake.answerReady({id});assert.equal(ready,1);
  t.mock.timers.tick(29900);assert.equal(wake.answer.id,id);
  wake.heardAnswer({id,text:'ano',accepted:false,confidence:.3});assert.equal(unclear,1);
  assert.equal(wake.getState().lastAnswer.outcome,'low_confidence');
  wake.heardAnswer({id,text:'ano vlastně ne',accepted:true,confidence:1});assert.equal(unclear,2);
  wake.heardAnswer({id,text:'ano',accepted:true,confidence:.95});assert.equal(await answer,true);
  assert.equal(wake.getState().waitingForAnswer,false);
  assert.equal(JSON.stringify(wake.getState()).includes('vlastně'),false); // No stored ambient speech.
});
test('missing readiness, silence, cancellation and another activity never imply consent',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});const {wake}=detector(t);
  let answer=wake.listenForAnswer(new AbortController().signal);t.mock.timers.tick(5000);assert.equal(await answer,null);
  answer=wake.listenForAnswer(new AbortController().signal);wake.answerReady({id:wake.answer.id});t.mock.timers.tick(30000);assert.equal(await answer,null);
  const c=new AbortController();answer=wake.listenForAnswer(c.signal);const old=wake.answer.id;c.abort();wake.answerReady({id:old});wake.heardAnswer({id:old,text:'ano'});assert.equal(await answer,null);
  answer=wake.listenForAnswer(new AbortController().signal);wake.pause(true,'live');assert.equal(await answer,null);assert.equal(wake.getState().paused,true);
});
test('callback remains usable by voice after timeout or failure, but closing ignores a delayed yes',async()=>{
  const controller=new AbortController(),hints=[],resolved=[],seen=[];let calls=0;
  await listenForCallback({requestId:'same',signal:controller.signal,active:()=>true,hint:x=>hints.push(x),resolve:x=>resolved.push(x),wait:async()=>{},api:async(path,body)=>{
    seen.push([path,body]);calls++;if(calls===1)return {answer:null};if(calls===2)throw Error('offline');return {answer:true};
  }});
  assert.deepEqual(resolved,[true]);assert.equal(calls,3);assert.ok(seen.every(x=>x[1].requestId==='same'));
  assert.ok(hints.some(x=>x.startsWith('Obnovuji')));assert.ok(hints.every(x=>!x.startsWith('Teď poslouchám')));
  let active=true;
  await listenForCallback({requestId:'old',signal:controller.signal,active:()=>active,hint(){},resolve(){assert.fail('stale yes');},api:async()=>{active=false;return {answer:true};}});
});
test('short confirmations use silence endpointing, ordinary discussion returns to semantic detection',()=>{
  for(const context of [{draft:true},{deletion:true},{spoken:'Mám vzkaz odeslat?'},{spoken:'Stačí říct ano.'}])assert.equal(conversationTurnDetection(context),confirmationTurns);
  assert.equal(confirmationTurns.silence_duration_ms,1800);assert.equal(confirmationTurns.create_response,false);assert.equal(confirmationTurns.interrupt_response,false);
  assert.equal(conversationTurnDetection({spoken:'Povídejte mi o zahradě.'}),conversationTurns);
});
test('the real voice handler handles a one-word final answer once, after playback, for either profile',async t=>{
  const source=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const answerSource=source.slice(source.indexOf('function answerVoiceQuestion('),source.indexOf('\nasync function callFromConversation('));
  const eventSource=source.slice(source.indexOf('async function onVoiceEvent('),source.indexOf("\n$('photo-talk')"));
  for(const voice of ['ash','sage']){
    const sent=[],track={enabled:false};let saved=0;
    const current={voice,owner:voice,question:new OpeningQuestion(),stream:{getAudioTracks:()=>[track]},dc:{readyState:'open',send:s=>sent.push(JSON.parse(s))}};
    current.mic=new ReplyMicrophone(current.stream,()=>{});t.after(()=>current.mic.close());
    const scope={config:{},live:current,conversationTurnDetection,draft:{awaitingConfirmation:true,preview(){},start(){}},$:()=>({open:false}),saveVoiceTurn:async()=>{saved++;},transcriptionReceipt:()=>({resolve(){}}),setState(){},touchLive(){},requestedPhoneContact:()=>null,wantsWebHome:()=>false,hasPanel:()=>true};
    const handlers=runInNewContext(answerSource+'\n'+eventSource+'\n({onVoiceEvent,answerVoiceQuestion})',scope);
    await handlers.onVoiceEvent({type:'response.created',response:{id:'ask'}},current);
    await handlers.onVoiceEvent({type:'output_audio_buffer.started',response_id:'ask'},current);
    await handlers.onVoiceEvent({type:'response.done',response:{id:'ask',status:'completed',output:[{type:'message',role:'assistant',content:[{type:'audio',transcript:'Mám vzkaz odeslat?'}]}]}},current);
    assert.equal(track.enabled,false);assert.equal(sent[0].session.audio.input.turn_detection.type,'server_vad');
    await handlers.onVoiceEvent({type:'output_audio_buffer.stopped',response_id:'ask'},current);
    await new Promise(r=>setTimeout(r,320));assert.equal(track.enabled,true);
    await handlers.onVoiceEvent({type:'input_audio_buffer.speech_started',item_id:'yes'},current);
    await handlers.onVoiceEvent({type:'input_audio_buffer.speech_stopped',item_id:'yes'},current);
    assert.equal(sent.filter(x=>x.type==='response.create').length,0);
    await handlers.onVoiceEvent({type:'conversation.item.input_audio_transcription.completed',item_id:'yes',transcript:'Ano.'},current);
    handlers.answerVoiceQuestion(current);
    assert.equal(sent.filter(x=>x.type==='response.create').length,1);assert.equal(current.inputTurn,'yes');assert.equal(saved,2);
  }
});
