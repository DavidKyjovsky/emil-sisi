import {defaultContacts} from '../public/contacts.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp,rm} from 'node:fs/promises';
import {createApp} from '../server.mjs';

test('the appliance cannot open management or read its instructions; remote management has its own token',async t=>{
  const directory=await mkdtemp('/tmp/sisi-management-');
  const app=await createApp({directory,managementHost:'127.0.0.1:4320',fetcher:()=>{throw Error('Unexpected external request');},browser:{close:async()=>{}}});
  await app.store.update({commonGuidance:'Private master instruction for management test.',aboutUser:'Private family background.'});
  const base=await app.listen(0);
  t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
  const request=(path,{remote=false,token='',body}={})=>new Promise((resolve,reject)=>{
    const r=http.request(base+path,{method:body?'POST':'GET',headers:{...(remote?{Host:'127.0.0.1:4320'}:{}),'X-Sisi-Token':token,'Content-Type':'application/json'}},res=>{
      let text='';res.setEncoding('utf8');res.on('data',v=>text+=v);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,text,json:()=>JSON.parse(text)}));
    });r.on('error',reject);r.end(body?JSON.stringify(body):undefined);
  });
  const local=(await request('/api/bootstrap')).json(),remote=(await request('/api/bootstrap',{remote:true})).json();
  assert.notEqual(local.token,remote.token);
  assert.equal(local.config.commonGuidance,undefined);assert.equal(local.config.aboutUser,undefined);
  assert.equal(remote.config.aboutUser,'Private family background.');
  const denied=await request('/sprava');assert.equal(denied.status,303);assert.equal(denied.headers.location,'/');
  assert.equal((await request('/guidance.js')).status,404);
  assert.doesNotMatch((await request('/')).text,/href="\/sprava"/);
  for(const path of ['/api/photo-descriptions','/api/guidance','/api/knowledge','/api/status','/api/config','/api/wake','/api/telegram/pair'])assert.equal((await request(path,{token:local.token})).status,403,path);
  assert.equal((await request('/api/photo-descriptions',{token:local.token,body:{enabled:false}})).status,403);
  const disabled=await request('/api/photo-descriptions',{remote:true,token:remote.token,body:{enabled:false}});
  assert.equal(disabled.status,200);assert.equal(disabled.json().enabled,false);
  assert.equal((await request('/api/guidance',{remote:true,token:local.token})).status,403);
  assert.match((await request('/api/guidance',{remote:true,token:remote.token})).text,/Private master instruction/);
  const phonePath='/api/phone-settings';
  const fakePassword='TestingSIP42';
  const phone={line:'123456',password:fakePassword,david:'+420 777 000 000',honza:'777 000 001',third:'777 000 002'};
  assert.equal((await request(phonePath,{token:local.token})).status,403);
  assert.equal((await request(phonePath,{token:local.token,body:phone})).status,403);
  assert.equal((await request(phonePath,{remote:true,token:local.token})).status,403);
  const saved=await request(phonePath,{remote:true,token:remote.token,body:phone});
  assert.equal(saved.status,200);
  assert.deepEqual(saved.json(),{configured:true,line:'123456',david:'+420777000000',honza:'+420777000001',third:'+420777000002',contacts:defaultContacts,helpText:app.store.config.helpText});
  const loaded=await request(phonePath,{remote:true,token:remote.token});
  assert.deepEqual(loaded.json(),saved.json());
  assert.ok(!loaded.text.includes(fakePassword));
  assert.ok(!(await request('/api/bootstrap')).text.includes('777000000'));
  assert.ok(!(await request('/api/bootstrap')).text.includes('777000002'));
  app.emergency.state={active:true,status:'countdown'};
  assert.equal((await request(phonePath,{remote:true,token:remote.token,body:phone})).status,409);
  app.emergency.state=null;
  assert.equal((await request(phonePath,{remote:true,token:remote.token,body:{...phone,david:'155'}})).status,400);
  assert.match((await request('/sprava',{remote:true})).text,/id="telefon"/);
  // Config broadcasts must not reintroduce the data omitted from bootstrap.
  const eventRequest=http.get(base+'/api/events');
  const event=await new Promise((resolve,reject)=>{eventRequest.on('response',res=>{let text='';res.setEncoding('utf8');res.on('data',part=>{text+=part;if(text.includes('event: config'))resolve(text);});app.tools.run('select_profile',{profile:'sisi'}).catch(reject);});eventRequest.on('error',reject);});
  eventRequest.destroy();
  assert.match(event,/"name":"Sisi"/);assert.doesNotMatch(event,/commonGuidance|aboutUser|Private/);
  assert.equal((await request('/api/tools',{token:local.token,body:{name:'select_profile',args:{profile:'emil'},callId:'select-test'}})).status,200);
});
