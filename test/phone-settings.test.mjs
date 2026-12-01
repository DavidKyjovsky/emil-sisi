import test from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import {PhoneSettings} from '../lib/phone-settings.mjs';
test('third phone migration preserves SIP credentials and both saved numbers across reopen',t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec("CREATE TABLE phone_settings(id INTEGER PRIMARY KEY,line TEXT,password TEXT,david TEXT,honza TEXT); INSERT INTO phone_settings VALUES(1,'123456','private-test','+420777000000','+420777000001')");
 const settings=new PhoneSettings(db);assert.equal(settings.credentials().password,'private-test');assert.equal(settings.credentials().honza,'+420777000001');assert.equal(settings.status().third,'');assert.equal(settings.status().password,undefined);
 settings.save({line:'123456',password:'',david:'777 000 000',honza:'777000001',third:'00420 777 000 002'});
 const restored=new PhoneSettings(db);assert.equal(restored.status().third,'+420777000002');assert.equal(restored.credentials().password,'private-test');
 restored.save({line:'123456',password:'',david:'777000000'});assert.equal(restored.status().third,'+420777000002');
 restored.save({line:'123456',password:'',david:'777000000',honza:'',third:'  '});assert.equal(restored.status().third,'');assert.equal(restored.status().honza,'');
});
test('normalized duplicate or invalid numbers are rejected atomically',t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());const settings=new PhoneSettings(db);const base={line:'123456',password:'test',david:'777000000',honza:'777000001',third:'777000002'};settings.save(base);const before=settings.credentials();
 for(const third of ['+420 777 000 000','00420777000001','155','not a number',null]){assert.throws(()=>settings.save({...base,third}));assert.deepEqual(settings.credentials(),before);}
});
