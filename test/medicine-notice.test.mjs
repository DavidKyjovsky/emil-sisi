import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {createApp} from '../server.mjs';
import {CalendarReminders} from '../lib/calendar-reminders.mjs';

test('confirmation closes only its medicine notice and emits IDs even after lease expiry',()=>{
 const events=[],wake={pause(){}};
 const r=new CalendarReminders({},wake,(type,data)=>events.push({type,data}));
 r.notice={kind:'medicine',id:'a',lease:'lease-a'};
 r.medicinesConfirmed(['b']);assert.equal(r.notice.id,'a');assert.equal(events.some(e=>e.type==='calendar-notice-close'),false);
 r.medicinesConfirmed(['a']);assert.equal(r.notice,null);assert.deepEqual(events.find(e=>e.type==='calendar-notice-close').data,{lease:'lease-a'});
 r.medicinesConfirmed(['expired']);assert.deepEqual(events.at(-1),{type:'reminders-updated',data:{confirmedMedicines:['expired']}});
 r.notice={kind:'event',id:'a',lease:'event-a'};r.medicinesConfirmed(['a']);assert.equal(r.notice.kind,'event');
});

test('voice and touch confirm exact doses via real API; voice still works without stored conversation history',async t=>{
 const directory=await mkdtemp('/tmp/sisi-med-confirm-');const events=[];
 const app=await createApp({directory,autoPhone:false,autoDescribePhotos:false,browser:{close:async()=>{}},fetcher:async url=>{assert.ok(url.endsWith('/calls'));return new Response('v=0\r\n');}});
 t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
 await app.store.update({provider:'openai',openaiKey:'synthetic',memoryEnabled:false});
 const origin=await app.listen(0),{token}=await (await fetch(origin+'/api/bootstrap')).json();
 const post=async(path,data)=>{const r=await fetch(origin+path,{method:'POST',headers:{'X-Sisi-Token':token,'Content-Type':'application/json'},body:JSON.stringify(data)});assert.equal(r.status,200);return r.json();};
 const today=app.store.medicines.view().today,earlier=Date.now()-86400000;
 app.store.medicines.save({name:'Acylpyrin',dose:'test',times:['00:00']},earlier);
 app.store.medicines.save({name:'Lék B',dose:'test',times:['00:00']},earlier);
 const rows=app.store.medicines.view().pending.filter(d=>d.date===today),a=rows.find(d=>d.name==='Acylpyrin'),b=rows.find(d=>d.name==='Lék B');
 const reminders=app.tools.calendarReminders;
 const oldBroadcast=reminders.broadcast;reminders.broadcast=(type,data)=>{events.push({type,data});oldBroadcast(type,data);};
 reminders.notice={...a,kind:'medicine',lease:'a'};
 await post('/api/realtime',{owner:'test',sdp:'v=0\r\n'});
 await post('/api/voice-memory',{owner:'test',item:'utterance',role:'user',text:'Vzala jsem si Acylpyrin.'});
 const confirmed=await post('/api/tools',{owner:'test',turn:'utterance',callId:'med-confirm-a',name:'medicines',args:{action:'confirm',ids:[a.id],quote:'Už jsem si vzal acylpyrin'}});
 assert.equal(confirmed.ok,true);assert.equal(reminders.notice,null);
 assert.equal(app.store.medicines.view().entries.find(d=>d.id===a.id).source,'voice');
 assert.equal(app.store.db.prepare('SELECT count(*) AS n FROM conversation_turns').get().n,0);
 assert.equal(app.store.medicines.view().entries.find(d=>d.id===b.id).confirmed,null);
 reminders.notice={...b,kind:'medicine',lease:'b'};
 const touched=await post('/api/medicines/confirm',{ids:[b.id]});assert.equal(touched.ok,true);assert.equal(reminders.notice,null);
 assert.equal(app.store.medicines.view().entries.find(d=>d.id===b.id).source,'touch');
 assert.ok(events.some(e=>e.type==='reminders-updated'&&e.data.confirmedMedicines?.includes(a.id)));
 assert.ok(events.some(e=>e.type==='reminders-updated'&&e.data.confirmedMedicines?.includes(b.id)));
});
