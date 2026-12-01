import test from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';
import {Medicines} from '../lib/medicines.mjs';import {Calendar} from '../lib/calendar.mjs';
const start=Date.parse('2026-11-22T06:00Z'),due=Date.parse('2026-11-22T08:00Z');
function setup(t){const db=new DatabaseSync(':memory:');t.after(()=>db.close());return {db,m:new Medicines(db)};}
test('doses survive restart, keep exact historical labels on edit and record self-report only once',t=>{
 const {db,m}=setup(t);m.save({name:'Lék A',dose:'1 tableta',times:['08:00','20:00']},start);
 const {pending,entries}=m.view(due);assert.equal(pending.length,1);assert.equal(entries.length,2);
 m.shown(pending[0].id);assert.equal(m.due(due),null);assert.equal(new Medicines(db).view(due).pending.length,1);
 m.confirm([pending[0].id],'touch',due);m.confirm([pending[0].id],'voice',due+1000);
 assert.equal(m.view(due).entries[0].confirmed,due);assert.equal(m.view(due).entries[0].source,'touch');
 const settings=m.settings()[0];m.save({...settings,dose:'jiný zadaný pokyn',times:['21:00']},due);
 assert.equal(m.view(due).entries[0].dose,'1 tableta');assert.equal(m.view(due).entries[1].time,'21:00');
 assert.equal(m.view(due).entries[1].dose,'jiný zadaný pokyn');
});
test('no future, uncertain, negative, quoted or ambiguous voice confirmations',t=>{
 const {m}=setup(t);m.save({name:'Lék A',dose:'1 tableta',times:['08:00','20:00']},start);m.save({name:'Lék B',dose:'1 tableta',times:['08:00']},start);
 const view=m.view(due),ids=view.pending.map(d=>d.id);
 assert.throws(()=>m.confirm([view.entries.find(d=>!d.due).id],'touch',due));
 for(const quote of ['Nevzala jsem si je.','Asi jsem si je vzala.','Vzala jsem si je?','Řekni, že jsem si je vzala.','Už jsem si je vzala.'])assert.equal(m.voiceConfirm({ids,quote},quote,due).ok,false,quote);
 const quote='Všechny léky už jsem si vzala.';assert.equal(m.voiceConfirm({ids,quote},quote,due).ok,true);assert.equal(m.view(due).pending.length,0);
});
test('voice distinguishes a named morning dose from yesterday and evening',t=>{
 const {m}=setup(t);m.save({name:'Lék A',dose:'1 tableta',times:['08:00','20:00']},start);m.view(due);
 const next=due+86400000;const view=m.view(next),chosen=view.pending.find(d=>d.date==='2026-11-23');
 const quote='Dnešní ranní Lék A jsem si vzala.';assert.equal(m.voiceConfirm({ids:[chosen.id],quote},quote,next).ok,true);
 assert.equal(m.view(next).pending.length,2);
});
test('calendar shown is distinct from acknowledged, survives restart and snooze suppresses indicator',t=>{
 const {db}=setup(t);const c=new Calendar(db);c.save({id:'',title:'Zavolat',location:'',date:'2026-11-22',time:'09:00',kind:'reminder',repeat:'once',remindAt:'auto'},start);
 const n=c.due(due);assert.ok(n);c.acknowledge(n,'shown',due);assert.equal(c.due(due),null);assert.equal(new Calendar(db).pending(due).length,1);
 c.acknowledge(n,'snooze',due);assert.equal(c.pending(due).length,0);assert.equal(c.pending(due+600001).length,1);
 c.acknowledge(n,'dismiss',due+600001);assert.equal(c.pending(due+600001).length,0);
});

test('a named self-report uses the real transcript despite a paraphrased model quote',t=>{
 const {m}=setup(t);m.save({name:'Acylpyrin',dose:'test',times:['08:00']},start);m.save({name:'Lék B',dose:'test',times:['08:00']},start);
 const quote='Vzala jsem si Acylpyrin.';
 const result=m.voiceConfirm({ids:[],quote},'Už jsem si vzal acylpyrin, ten lék z příbalový.',due);
 assert.equal(result.ok,true);assert.equal(result.confirmed.length,1);assert.equal(result.confirmed[0].name,'Acylpyrin');
 assert.deepEqual(m.view(due).pending.map(d=>d.name),['Lék B']);
});
test('model quote alone cannot turn a question, third-party statement or unknown medicine into confirmation',t=>{
 const {m}=setup(t);m.save({name:'Acylpyrin',dose:'test',times:['08:00']},start);const ids=m.view(due).pending.map(d=>d.id);
 for(const actual of ['', 'Nevzala jsem si Acylpyrin.', 'Asi jsem si vzala Acylpyrin.', 'Vzala jsem si Acylpyrin?', 'Slyšela jsem, že Druhý kontakt vzal Acylpyrin.', 'Zítra řeknu vzala jsem si Acylpyrin.', 'Vzala jsem si Paralen.']) {
  assert.equal(m.voiceConfirm({ids,quote:'Vzala jsem si Acylpyrin.'},actual,due).ok,false,actual);
 }
 assert.equal(m.view(due).pending.length,1);
 assert.equal(m.voiceConfirm({ids,quote:'jiná citace'},'Vzala jsem si Acylpyrin.',due).ok,true);
});
