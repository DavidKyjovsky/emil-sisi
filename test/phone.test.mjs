import test from 'node:test';
import assert from 'node:assert/strict';
import {FamilyPhone,callerContact} from '../lib/phone.mjs';
import {WakeService,phoneAnswer} from '../lib/wake.mjs';
const credentials={line:'123456',password:'dummy',david:'+420777000000',honza:'+420777000001'};
function harness(t) {
 const sent=[],states=[];
 const wake=new WakeService(()=>{},{});
 Object.assign(wake,{status:'listening',czech:true,process:{stdin:{writable:true,write:()=>{}}}});
 const phone=new FamilyPhone({credentials:()=>credentials},wake,(_,s)=>states.push(s));
 const transport=phone.transport={credentials,registered:true,controller:new AbortController(),socket:{destroyed:false,write:msg=>sent.push(JSON.parse(msg.slice(msg.indexOf(':')+1,-1))),destroy(){this.destroyed=true;}}};
 transport.ready=Promise.resolve(transport);phone.keepRegistered=true;
 const event=(type,extra={})=>phone.onEvent(transport,{type,id:'sip-call',direction:'incoming',...extra});
 const incoming=()=>event('CALL_INCOMING',{peeruri:'sip:00420777000000@sip.odorik.cz'});
 t.after(()=>phone.close());
 return {phone,wake,sent,states,transport,event,incoming};
}
test('caller name uses the complete stored number, never a SIP display name',()=>{
 for (const uri of ['sip:00420777000000@host','sip:+420777000000@host','sip:777000000@host']) assert.equal(callerContact(uri,credentials),'david');
 for(const uri of ['sip:7770000010@host','sip:anonymous@host','Rodina <sip:123@host>','sip:777000002@host'])assert.equal(callerContact(uri,credentials),'unknown');
});
test('incoming call waits for acceptance and registration survives hangup',async t=>{
 const h=harness(t);h.incoming();const id=h.phone.state.id;
 assert.equal(h.phone.state.status,'incoming');assert.equal(h.phone.state.contact,'První kontakt');assert.deepEqual(h.sent,[]);
 assert.equal(h.phone.accept(id),false);assert.equal(h.phone.accept('stale'),false);
 assert.equal(h.phone.ready(id),true);assert.equal(h.phone.state.status,'incoming');assert.deepEqual(h.sent,[]);
 const listening=h.phone.listenForAcceptance(id);assert.equal(h.wake.answer.kind,'phone');h.wake.answerReady({id:h.wake.answer.id});
 h.wake.heardAnswer({id:h.wake.answer.id,text:'přijmout hovor nebo odmítnout hovor'});assert.deepEqual(h.sent,[]);
 h.wake.heardAnswer({id:h.wake.answer.id,text:'Přijmout hovor.'});await listening;
 assert.equal(h.sent.at(-1).command,'accept');assert.equal(h.wake.paused,true);assert.equal(h.phone.state.status,'answering');
 h.event('CALL_ESTABLISHED');assert.equal(h.phone.state.status,'connected');
 h.event('CALL_CLOSED');assert.equal(h.phone.active,false);assert.equal(h.phone.availability().registered,true);assert.equal(h.wake.paused,false);
});
test('cancellation invalidates pending speech; stale yes cannot accept the next caller',async t=>{
 const h=harness(t);h.incoming();const id=h.phone.state.id;h.phone.ready(id);const pending=h.phone.listenForAcceptance(id),old=h.wake.answer.id;
 h.event('CALL_CLOSED');await pending;assert.equal(h.phone.active,false);assert.equal(h.wake.answer,null);
 h.incoming();h.phone.ready(h.phone.state.id);const next=h.phone.listenForAcceptance(h.phone.state.id);
 h.wake.heardAnswer({id:old,text:'ano'});assert.deepEqual(h.sent,[]);
 assert.equal(h.phone.accept(id),false);h.event('CALL_CLOSED');await next;
});
test('voice rejection never accepts, and unrelated call events cannot close current call',async t=>{
 const h=harness(t);h.incoming();const id=h.phone.state.id;h.phone.ready(id);const listening=h.phone.listenForAcceptance(id);
 h.wake.answerReady({id:h.wake.answer.id});h.wake.heardAnswer({id:h.wake.answer.id,text:'Odmítnout hovor'});await listening;
 assert.deepEqual(h.sent.map(x=>x.command),['hangup']);
 h.event('CALL_CLOSED',{id:'stale-call'});assert.equal(h.phone.active,true);
 h.event('CALL_CLOSED');assert.equal(h.phone.active,false);assert.equal(h.phone.state.status,'finished');
});
test('timeout never answers; missing hangup acknowledgement terminates the transport',t=>{
 t.mock.timers.enable({apis:['setTimeout']});const h=harness(t);h.incoming();
 t.mock.timers.tick(55001);assert.deepEqual(h.sent.map(x=>x.command),['hangup']);
 t.mock.timers.tick(1501);assert.equal(h.phone.active,false);assert.equal(h.phone.transport,null);assert.equal(h.wake.paused,false);
});
test('outgoing calls reuse registration and wait for microphone handoff',async t=>{
 const h=harness(t);h.phone.start('honza');assert.equal(h.phone.state.status,'preparing');assert.deepEqual(h.sent,[]);
 h.phone.ready(h.phone.state.id);await new Promise(setImmediate);
 assert.equal(h.sent.at(-1).command,'dial');assert.match(h.sent.at(-1).params,/00420777000001/);
 h.event('CALL_RINGING',{direction:'outgoing'});h.event('CALL_ESTABLISHED',{direction:'outgoing'});assert.equal(h.phone.state.status,'connected');
 h.event('CALL_CLOSED',{direction:'outgoing'});assert.equal(h.phone.transport,h.transport);
});
test('connection loss releases microphone and schedules registration recovery',t=>{
 t.mock.timers.enable({apis:['setTimeout']});const h=harness(t);h.incoming();let attempts=0;h.phone.listen=()=>{attempts++;};
 h.phone.dropTransport(h.transport);assert.equal(h.phone.active,false);assert.equal(h.wake.paused,false);
 t.mock.timers.tick(2001);assert.equal(attempts,1);h.phone.close();t.mock.timers.tick(60001);assert.equal(attempts,1);
});
test('phone grammar rejects quoted instructions, hesitation and negation',()=>{
 for(const text of ['ano','Přijmout hovor!','Zvedni telefon','přijmi hovor'])assert.equal(phoneAnswer(text),true);
 for(const text of ['ne','odmítnout hovor','odmítni hovor','nebrat'])assert.equal(phoneAnswer(text),false);
 for(const text of ['ne přijmout hovor','ano vlastně ne','Chcete přijmout hovor? Stačí říct ano.','přijmout hovor nebo odmítnout hovor','nevím'])assert.equal(phoneAnswer(text),null);
});
test('registration snapshot recognizes the installed baresip response after a missed initial event',t=>{
 const h=harness(t);h.transport.registered=false;
 h.phone.onEvent(h.transport,{response:true,ok:true,token:'registration',data:'0 - sip:123456@example  \u001b[32mOK \u001b[;m  Expires 120s\n'});
 assert.equal(h.phone.availability().registered,true);
});
test('each ringing cycle disarms old recognition, including already resolved but not handled speech',async t=>{
 const h=harness(t);h.incoming();const id=h.phone.state.id;h.phone.ready(id);
 const first=h.phone.listenForAcceptance(id),oldId=h.wake.answer.id;
 h.wake.answerReady({id:oldId});h.wake.heardAnswer({id:oldId,text:'ano'});
 assert.equal(h.phone.silenceForAnnouncement(id),true);
 await first;assert.deepEqual(h.sent,[]);assert.equal(h.wake.paused,true);
 const second=h.phone.listenForAcceptance(id),currentId=h.wake.answer.id;
 h.wake.heardAnswer({id:oldId,text:'ano'});assert.deepEqual(h.sent,[]);
 h.wake.answerReady({id:currentId});h.wake.heardAnswer({id:currentId,text:'ano'});await second;assert.equal(h.sent.at(-1).command,'accept');
 assert.equal(h.phone.silenceForAnnouncement(id),false);
});

test('third saved contact uses the stored number in the existing SIP transport',async t=>{
 const h=harness(t);h.phone.settings.credentials=()=>({...credentials,third:'+420777000002'});
 h.phone.start('third');assert.equal(h.phone.state.contact,'Třetí kontakt');
 h.phone.ready(h.phone.state.id);await new Promise(setImmediate);
 assert.equal(h.sent.at(-1).command,'dial');assert.match(h.sent.at(-1).params,/00420777000002/);
 h.event('CALL_CLOSED',{direction:'outgoing'});
});
test('help playback waits for the full generated message and ignores cancellation during preparation',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const h=harness(t),completed=[];
 const session={id:'alert',alert:true};h.phone.session=session;
 h.phone.recordings={helpAudio:async()=>({path:'/tmp/synthetic-help.wav',durationMs:31000})};
 h.phone.request=async()=>{};h.phone.hangup=(...args)=>completed.push(args);
 await h.phone.playAlert(session,h.transport);
 t.mock.timers.tick(19000);assert.equal(session.messagePlayed,undefined);assert.deepEqual(completed,[]);
 t.mock.timers.tick(12000);assert.equal(session.messagePlayed,true);assert.equal(completed.length,1);
 let release;h.phone.recordings={helpAudio:()=>new Promise(r=>release=r)};let commands=0;h.phone.request=async()=>{commands++;};
 const pending=h.phone.playAlert(session,h.transport);h.phone.session=null;release({path:'/tmp/synthetic-help.wav',durationMs:1000});await pending;assert.equal(commands,0);
});
