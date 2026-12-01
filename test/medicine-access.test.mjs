import test from 'node:test';import assert from 'node:assert/strict';import http from 'node:http';import {mkdtemp,rm} from 'node:fs/promises';import {createApp} from '../server.mjs';
test('schedule is management-only; dose confirmation is local; forged model confirmation cannot acknowledge',async t=>{
 const directory=await mkdtemp('/tmp/sisi-medicine-access-');const app=await createApp({directory,autoPhone:false,autoDescribePhotos:false,managementHost:'127.0.0.1:4320',browser:{close:async()=>{}},fetcher:()=>{throw Error('No network');}});const origin=await app.listen(0);
 t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
 const request=(path,body,remote=false,token='')=>new Promise((resolve,reject)=>{const req=http.request(origin+path,{method:body?'POST':'GET',headers:{...(remote?{Host:'127.0.0.1:4320'}:{}),'X-Sisi-Token':token,'Content-Type':'application/json'}},res=>{let text='';res.on('data',c=>text+=c);res.on('end',()=>resolve({status:res.statusCode,data:JSON.parse(text)}));});req.on('error',reject);req.end(body?JSON.stringify(body):undefined);});
 const local=(await request('/api/bootstrap')).data,remote=(await request('/api/bootstrap',null,true)).data;
 const payload={name:'Testovací lék',dose:'Testovací dávka',times:['23:59']};
 assert.equal((await request('/api/medicine-settings',payload,false,local.token)).status,403);
 assert.equal((await request('/api/medicine-settings',payload,true,remote.token)).data.ok,true);
 assert.equal((await request('/api/medicines/confirm',{ids:['fake']},true,remote.token)).status,403);
 assert.equal((await request('/api/tools',{name:'medicines',args:{action:'confirm',ids:[],quote:'Vzala jsem si léky.'},callId:'forged'},false,local.token)).data.ok,false);
 assert.equal((await request('/api/emergency/start',{},true,remote.token)).status,403);
 assert.equal((await request('/api/emergency-test',{davidOnly:true},false,local.token)).status,404);
 assert.equal((await request('/api/emergency-test',{davidOnly:true},true,remote.token)).status,404);
 assert.equal((await request('/api/emergency-mode',null,false,local.token)).status,404);
 assert.equal(app.emergency.state,null);
});
