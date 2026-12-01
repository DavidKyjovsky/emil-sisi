import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp,rm} from 'node:fs/promises';
import {createApp} from '../server.mjs';
import {WiFi} from '../lib/wifi.mjs';
import {playAudio} from '../public/core.js';

test('Wi-Fi keeps credentials out of status and rejects concurrent or malformed changes',async()=>{
  let finish;const requests=[];
  const wifi=new WiFi({available:true,run:async input=>{requests.push(input);return input.action==='connect'?new Promise(resolve=>finish=resolve):{available:true,connected:false,networks:[]};}});
  await wifi.status();
  const joining=wifi.connect({ssid:'Test: síť',password:'Test_42!'});
  assert.equal((await wifi.status()).busy,true);
  assert.equal((await wifi.status()).password,undefined);
  await assert.rejects(wifi.connect({ssid:'jiná',password:'Test_42!'}),/předchozí/);
  finish({ok:true,state:{available:true,connected:true,ssid:'Test: síť',networks:[]}});
  await joining;assert.equal((await wifi.status()).connected,true);
  await assert.rejects(wifi.connect({ssid:'Test\ncommand',password:'Test_42!'}),/zkontrolujte/);
  assert.equal(requests.filter(x=>x.action==='connect').length,1);
});

test('touch Wi-Fi requires the local authenticated origin and does not store the password in assistant data',async t=>{
  const directory=await mkdtemp('/tmp/sisi-wifi-');let received;
  const wifi={status:async()=>({available:true,connected:false,networks:[]}),connect:async input=>{received=input;return {ok:true,message:'Připojeno.'};}};
  const app=await createApp({directory,wifi,managementHost:'127.0.0.1:4320',fetcher:()=>{throw Error('No cloud requests');},browser:{close:async()=>{}}});
  const base=await app.listen(0);t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
  const {token}=await (await fetch(base+'/api/bootstrap')).json();
  const input={ssid:'Test: síť',password:'Secret-test-42!',allowOpen:false};
  const post=(headers={})=>fetch(base+'/api/wifi/connect',{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(input)});
  assert.equal((await post()).status,403);
  assert.equal((await post({'X-Sisi-Token':token,Origin:'https://elsewhere.example'})).status,403);
  const remoteRequest=(path,token='',data)=>new Promise((resolve,reject)=>{
    const req=http.request(base+path,{method:data?'POST':'GET',headers:{Host:'127.0.0.1:4320','X-Sisi-Token':token,'Content-Type':'application/json'}},res=>{
      let text='';res.on('data',part=>text+=part);res.on('end',()=>resolve({status:res.statusCode,data:JSON.parse(text)}));
    });req.on('error',reject);req.end(data?JSON.stringify(data):undefined);
  });
  const remote=(await remoteRequest('/api/bootstrap')).data;
  assert.equal((await remoteRequest('/api/wifi/connect',remote.token,input)).status,403);
  assert.equal((await post({'X-Sisi-Token':token})).status,200);assert.deepEqual(received,input);
  assert.equal(app.store.db.prepare('SELECT count(*) AS n FROM conversation_turns').get().n,0);
  assert.doesNotMatch(JSON.stringify(app.store.publicConfig()),/Secret-test/);
  assert.doesNotMatch(JSON.stringify(app.store.events),/Secret-test/);
  assert.equal((await fetch(base+'/api/guidance',{headers:{'X-Sisi-Token':token}})).status,403);
});

test('audio retries transient starts, ignores superseded streams, and reports a genuine current failure once',async()=>{
  let count=0,failures=0;const waits=[];
  const options={valid:()=>true,failed:()=>failures++,wait:async ms=>waits.push(ms)};
  assert.equal(await playAudio({play:async()=>{if(++count===1)throw Error('Interrupted stream');}},options),true);
  assert.equal(count,2);assert.equal(failures,0);assert.deepEqual(waits,[200]);
  let valid=true;
  assert.equal(await playAudio({play:async()=>{valid=false;throw Error('Previous stream was replaced');}},{...options,valid:()=>valid}),false);
  assert.equal(failures,0);
  count=0;
  assert.equal(await playAudio({play:async()=>{count++;throw Error('NotAllowedError');}},options),false);
  assert.equal(count,3);assert.equal(failures,1);
});
