import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {FamilyDraft} from '../lib/family-draft.mjs';

test('draft needs a later turn after every correction, cancels, and cannot send an obsolete body',async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  let sends=0;
  const delivered=async()=>{sends++;return {ok:true,status:'accepted'};};
  const draft=new FamilyDraft(db);
  assert.equal((await draft.send('Přijedu v pátek.','first',delivered)).status,'needs_confirmation');
  assert.equal((await draft.send('Přijedu v pátek.','first',delivered)).status,'needs_confirmation');
  draft.edit('update','Přijedu v sobotu.','correction');
  assert.equal((await draft.send('Přijedu v sobotu.','correction',delivered)).status,'needs_confirmation');
  assert.equal(sends,0);
  const restored=new FamilyDraft(db);
  assert.equal(restored.view().message,'Přijedu v sobotu.');
  assert.equal((await restored.send('Přijedu v sobotu.','confirmed',delivered)).status,'accepted');
  assert.equal((await restored.send('Přijedu v sobotu.','repeated',delivered)).status,'accepted');
  assert.equal(sends,1);
  assert.match(restored.edit('cancel','','close').message,/nelze vzít zpět/);
  restored.edit('start','Nový vzkaz.','new');
  restored.edit('cancel','','cancelled');
  assert.equal(restored.view(),null);
  assert.equal(restored.edit('update','Pozdní úprava.','cancelled').ok,false);
  assert.equal((await restored.send('Nový vzkaz.','later',delivered)).status,'cancelled');
  assert.equal(sends,1);
});

test('concurrent sends, lost receipts and restarts never replay a message',async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const draft=new FamilyDraft(db);let sends=0,finish;
  draft.edit('start','Ahoj.','first');
  const sending=draft.send('Ahoj.','yes',()=>{sends++;return new Promise(resolve=>finish=resolve);});
  assert.equal(draft.edit('cancel','','stop').ok,false);
  assert.equal((await draft.send('Ahoj.','again',()=>{sends++;})).status,'unknown');
  assert.equal(new FamilyDraft(db).view().status,'unknown');
  finish({ok:false,status:'unknown'});await sending;
  assert.equal((await new FamilyDraft(db).send('Ahoj.','retry',()=>{sends++;})).status,'unknown');
  assert.equal(sends,1);
});

test('returning home preserves the draft and the delivery receipt without reopening after reconnect or restart',async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const draft=new FamilyDraft(db);let sends=0,finish;
  draft.edit('start','Už jsme dorazili domů.','dictation');
  draft.hide();
  assert.equal(new FamilyDraft(db).view().visible,false);
  assert.equal(draft.edit('read','','').draft.visible,true);
  const sending=draft.send('Už jsme dorazili domů.','confirmed',()=>{sends++;return new Promise(resolve=>finish=resolve);});
  draft.hide();
  finish({ok:true,status:'accepted'});await sending;
  const restored=new FamilyDraft(db);
  assert.equal(restored.view().visible,false);
  assert.equal(restored.view().status,'accepted');
  assert.equal(restored.view().message,'Už jsme dorazili domů.');
  assert.equal((await restored.send('Už jsme dorazili domů.','repeated',()=>{sends++;})).status,'accepted');
  assert.equal(sends,1);
});
