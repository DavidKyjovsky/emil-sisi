import test from 'node:test';import assert from 'node:assert/strict';import http from 'node:http';import {mkdtemp,rm} from 'node:fs/promises';import {createApp} from '../server.mjs';
test('weather location is management-only and the AI reads the same saved place after restart',async t=>{
 const directory=await mkdtemp('/tmp/sisi-weather-access-');let app=await createApp({directory,autoPhone:false,autoDescribePhotos:false,managementHost:'127.0.0.1:4320',browser:{close:async()=>{}},fetcher:async()=>{throw Error('Offline');}}),origin=await app.listen(0);
 t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
 const req=(path,body,remote=false,token='')=>new Promise((resolve,reject)=>{const r=http.request(origin+path,{method:body?'POST':'GET',headers:{...(remote?{Host:'127.0.0.1:4320'}:{}),'X-Sisi-Token':token,'Content-Type':'application/json'}},res=>{let text='';res.on('data',c=>text+=c);res.on('end',()=>resolve({status:res.statusCode,data:JSON.parse(text)}));});r.on('error',reject);r.end(body?JSON.stringify(body):undefined);});
 const local=(await req('/api/bootstrap')).data.token,remote=(await req('/api/bootstrap',null,true)).data.token;
 const p={name:'Brno',region:'Jihomoravský kraj',country:'Česko',latitude:49.2,longitude:16.6,timezone:'Europe/Prague'};
 assert.equal((await req('/api/weather-settings',p,false,local)).status,403);assert.equal((await req('/api/weather-search?query=Brno',null,false,local)).status,403);assert.equal((await req('/weather-admin.js',null,false,local)).status,404);
 assert.equal((await req('/api/weather-settings',p,true,remote)).data.name,'Brno');assert.equal((await app.tools.run('get_weather',{})).location.name,'Brno');assert.equal((await req('/api/weather',null,false,local)).data.ok,false);
 await app.close();app=await createApp({directory,autoPhone:false,autoDescribePhotos:false,browser:{close:async()=>{}},fetcher:async()=>{throw Error('Offline');}});origin=await app.listen(0);assert.equal(app.store.weather.location().name,'Brno');
});
