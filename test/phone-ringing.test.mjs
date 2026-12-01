import test from 'node:test';
import assert from 'node:assert/strict';
import {incomingRinging} from '../public/phone-ringing.js';
const flush=()=>new Promise(setImmediate);
function harness(){
 const calls=[],sounds=[],waits=[],hints=[];
 const ringing=incomingRinging({api:async(path,body)=>{calls.push({path,id:body.id});return {ok:true};},profile:()=> 'emil',hint:t=>hints.push(t),
 createAudio:src=>{const audio={src,paused:false,play(){this.playing=true;return Promise.resolve();},pause(){this.paused=true;}};sounds.push(audio);return audio;},
 sleep:(ms,signal)=>new Promise(resolve=>{waits.push({ms,resolve});signal.addEventListener('abort',resolve,{once:true});})});
 return {ringing,calls,sounds,waits,hints};
}
test('announcement, ringtone asset and eight-second listening gaps repeat with server gating before sound',async()=>{
 const h=harness(),done=h.ringing.start({id:'one',caller:'david'});await flush();
 assert.deepEqual(h.calls.map(x=>x.path),['/api/phone-notify']);assert.match(h.sounds[0].src,/voldavid/);assert.equal(h.sounds[0].volume,1);
 h.sounds[0].onended();await flush();assert.equal(h.waits[0].ms,400);assert.equal(h.calls.length,1);
 h.waits[0].resolve();await flush();assert.equal(h.calls.at(-1).path,'/api/phone-listen');assert.equal(h.waits[1].ms,8000);
 h.waits[1].resolve();await flush();assert.equal(h.calls.at(-1).path,'/api/phone-notify');assert.equal(h.sounds.length,2);
 h.ringing.stop();await done;assert.equal(h.sounds[1].paused,true);assert.equal(h.sounds[1].onended,null);
 assert.equal(h.calls.filter(x=>x.path==='/api/phone-listen').length,1);
});
test('hangup in a quiet gap prevents another sound or recognition request',async()=>{
 const h=harness(),done=h.ringing.start({id:'one',caller:'honza'});await flush();h.sounds[0].onended();await flush();h.waits[0].resolve();await flush();
 h.ringing.stop();await done;assert.equal(h.sounds.length,1);assert.equal(h.calls.length,2);
});
test('expired call response cannot play sound for the old or next caller',async()=>{
 let resolve;const sounds=[];
 const ring=incomingRinging({api:()=>new Promise(r=>resolve=r),profile:()=> 'sisi',hint(){},createAudio:()=>sounds.push('unexpected')});
 const done=ring.start({id:'expired'});ring.stop();resolve({ok:true});await done;assert.deepEqual(sounds,[]);
});
test('playback failure opens one quiet answer window without retrying sound',async()=>{
 const h=harness(),done=h.ringing.start({id:'one',caller:'unknown'});await flush();h.sounds[0].onerror();await flush();h.waits[0].resolve();await done;
 assert.equal(h.calls.at(-1).path,'/api/phone-listen');assert.equal(h.sounds.length,1);
});
