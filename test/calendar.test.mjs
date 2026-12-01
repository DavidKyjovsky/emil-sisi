import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Calendar } from '../lib/calendar.mjs';

test('new calendars are empty; configured anniversaries survive restart without private seeds', () => {
 const db=new DatabaseSync(':memory:');const calendar=new Calendar(db);assert.equal(calendar.items().length,0);
 const saved=calendar.save({id:'',title:'Narozeniny přítele',location:'',date:'1980-04-12',time:'',kind:'event',repeat:'yearly',remindAt:'auto'});
 assert.equal(new Calendar(db).agenda({from:'2027-01-01',to:'2027-12-31'}).entries[0].startsOn,'2027-04-12');
 calendar.cancel(saved.entry.id);assert.equal(new Calendar(db).items().length,0);db.close();
});

test('a missed reminder is recoverable before the event, can be snoozed, and is delivered once after restart', () => {
  const db = new DatabaseSync(':memory:');
  const calendar = new Calendar(db);
  const now = Date.parse('2026-11-21T08:00Z');
  const args = {id:'',title:'Oční kontrola',location:'Poliklinika',date:'2026-11-21',time:'10:30',kind:'event',repeat:'once',remindAt:'2026-11-21T09:30'};
  const saved = calendar.save(args,now);
  assert.equal(saved.reminder,'2026-11-21 09:30');
  assert.equal(calendar.due(now),null);
  const later = Date.parse('2026-11-21T08:40Z');
  const notice = new Calendar(db).due(later);
  assert.equal(notice.id,saved.entry.id);
  calendar.acknowledge(notice,'snooze',later);
  assert.equal(calendar.due(later),null);
  const afterSnooze = later + 600000;
  assert.equal(new Calendar(db).due(afterSnooze).title,'Oční kontrola');
  calendar.acknowledge(notice,'shown',afterSnooze);
  assert.equal(new Calendar(db).due(afterSnooze),null);
  calendar.save({...saved.entry,time:'11:30',remindAt:'auto'},later);
  assert.equal(calendar.due(Date.parse('2026-11-21T10:05Z')).time,'11:30');
  assert.throws(() => calendar.acknowledge(notice,'dismiss'), /změnila/);
  const end = Date.parse('2026-11-21T10:35Z');
  assert.equal(calendar.due(end),null);
  assert.equal(calendar.agenda({from:'2026-11-21',to:'2026-11-21'},end).entries[0].missed,true);
  db.close();
});

test('uses Prague calendar days and rejects time skipped by the spring clock change', () => {
  const db = new DatabaseSync(':memory:');
  const calendar = new Calendar(db);
  assert.equal(calendar.agenda({},Date.parse('2026-11-22T23:05Z')).today,'2026-11-23');
  const args = {id:'',title:'Zalít květiny',location:'',date:'2027-03-28',time:'02:15',kind:'reminder',repeat:'once',remindAt:'auto'};
  assert.throws(() => calendar.save(args,Date.parse('2027-01-01T08:00Z')), /neexistuje/);
  db.close();
});
