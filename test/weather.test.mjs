import test from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import {Weather} from '../lib/weather.mjs';
const prague={name:'Praha',region:'Praha',country:'Česko',latitude:50,longitude:14,timezone:'Europe/Prague'},brno={...prague,name:'Brno',latitude:49.2,longitude:16.6};
const sample=(date='2026-11-22',min=22,max=27)=>({daily:{time:[date],temperature_2m_min:[min],temperature_2m_max:[max],weather_code:[2],precipitation_probability_max:[10],precipitation_sum:[0],wind_speed_10m_max:[12]}});
function setup(t,fetcher){const db=new DatabaseSync(':memory:');let now=Date.parse('2026-11-22T09:00Z');const w=new Weather({db},fetcher,()=>now);t.after(async()=>{await w.close();db.close();});return {w,db,advance:ms=>now+=ms};}
test('weather is cached across restart, labelled stale on failure and never yesterday or another town',async t=>{
 let calls=0,fail=false;const h=setup(t,async url=>{calls++;assert.equal(new URL(url).hostname,'api.open-meteo.com');if(fail)throw Error('Offline');return {ok:true,json:async()=>sample()};});
 const first=await h.w.forecast();assert.equal(first.days[0].min,22);assert.equal(first.days[0].symbol,'⛅');assert.equal(calls,1);
 await h.w.forecast();assert.equal(calls,1);const restored=new Weather({db:h.db},h.w.fetcher,h.w.now);assert.equal((await restored.forecast()).ok,true);assert.equal(calls,1);
 fail=true;h.advance(31*60000);assert.equal((await h.w.forecast()).stale,true);
 h.w.save(brno);assert.equal((await h.w.forecast()).ok,false);
 h.w.save(first.location);h.advance(24*3600000);assert.equal((await h.w.forecast()).ok,false);await restored.close();
});
test('requests coalesce; old town completion cannot replace new town cache; null temperature is not zero',async t=>{
 const resolves=[];const h=setup(t,()=>new Promise(r=>resolves.push(r)));const a=h.w.forecast(),same=h.w.forecast();assert.equal(resolves.length,1);h.w.save(brno);const b=h.w.forecast();assert.equal(resolves.length,2);
 resolves[1]({ok:true,json:async()=>sample('2026-11-22',5,8)});await b;resolves[0]({ok:true,json:async()=>sample()});await a;await same;assert.equal((await h.w.forecast()).location.name,'Brno');assert.equal((await h.w.forecast()).days[0].min,5);
 h.w.save(prague);const invalid=h.w.forecast();resolves[2]({ok:true,json:async()=>sample('2026-11-22',null,8)});assert.equal((await invalid).ok,false);
});
test('place search uses fixed provider and validates coordinates and timezone',async t=>{
 const h=setup(t,async url=>{assert.equal(new URL(url).hostname,'geocoding-api.open-meteo.com');return {ok:true,json:async()=>({results:[{...brno,admin1:'Jihomoravský kraj'}]})};});
 assert.equal((await h.w.search('Brno'))[0].name,'Brno');assert.throws(()=>h.w.save({...brno,latitude:NaN}));assert.throws(()=>h.w.save({...brno,timezone:'fake'}));await assert.rejects(h.w.search('a'));
});
