import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {Gallery} from '../lib/gallery.mjs';
import {photoCriteria} from '../lib/photo-search.mjs';
const jpeg=readFileSync(new URL('./fixtures/tiny.jpg',import.meta.url));
function fixture(t) {
  const db=new DatabaseSync(':memory:'),gallery=new Gallery(db);
  t.after(()=>db.close());
  const add=(title,at='2026-11-05T12:00:00Z')=>{
    const id=randomUUID();gallery.add(id,title,jpeg,{display:false});
    db.prepare('UPDATE photos SET at=? WHERE id=?').run(at,id);return id;
  };
  return {db,gallery,add};
}
test('last week uses Prague calendar boundaries, including a daylight-saving change',t=>{
  const {gallery,add}=fixture(t);
  add('Před','2026-11-01T22:59:59Z');
  const first=add('Pondělí','2026-11-01T23:00:00Z'),last=add('Neděle','2026-11-08T22:59:59Z');
  add('Potom','2026-11-08T23:00:00Z');
  const r=gallery.search({period:'last_week'},new Date('2026-11-13T12:00:00Z'));
  assert.deepEqual(r.photos.map(p=>p.id),[last,first]);
  assert.equal(r.criteria.from,'2026-11-02');assert.equal(r.criteria.to,'2026-11-08');
  add('Před změnou','2026-03-22T22:59:59Z');
  const dstFirst=add('Pondělí','2026-03-22T23:00:00Z'),dstLast=add('Neděle','2026-03-29T21:59:59Z');
  add('Po změně','2026-03-29T22:00:00Z');
  assert.deepEqual(gallery.search({period:'last_week'},new Date('2026-03-29T22:30:00Z')).photos.map(p=>p.id),[dstLast,dstFirst]);
  const year=photoCriteria({period:'last_month'},new Date('2027-01-01T00:00:00Z'));
  assert.equal(year.from,'2026-12-01');assert.equal(year.to,'2026-12-31');
  assert.equal(photoCriteria({period:'yesterday'},new Date('2026-11-12T23:30:00Z')).from,'2026-11-12');
});
test('Czech caption and time filters combine; no match preserves the current display and selection',t=>{
  const {gallery,add}=fixture(t);
  const frog=add('Zelená ŽÁBA u jezírka');add('Žába v létě','2026-07-05T10:00:00Z');add('Zábava na zahradě');
  const blank=add('');add('Fotka od rodiny');
  const r=gallery.search({query:'s zabou',period:'last_week'},new Date('2026-11-13T12:00:00Z'));
  assert.equal(r.total,1);assert.equal(r.photo.id,frog);
  assert.equal(gallery.search({query:'žába u jezírka'}).total,1);
  assert.equal(gallery.search({query:'Rodina'}).total,0);
  assert.equal(gallery.search({query:'slon'}).total,0);
  assert.equal(gallery.current().id,frog);assert.equal(gallery.navigate('next').id,frog);
  assert.ok(gallery.search({period:'custom',from:'2026-11-05',to:'2026-11-05'}).photos.some(p=>p.id===blank));
  const prior=gallery.current().id;
  for(const args of [{period:'custom',from:'2026-02-30'},{period:'custom',from:'2026-11-10',to:'2026-11-01'},{period:'last_week',from:'2026-11-01'},{period:'custom'},{period:'nonsense'},{query:'!!!'}]) {
    assert.throws(()=>gallery.search(args));assert.equal(gallery.current().id,prior);
  }
});
test('filtered navigation survives restart and slideshow stays inside the complete result set',t=>{
  const {gallery,db,add}=fixture(t),ids=[];
  for(let i=0;i<15;i++) ids.push(add('Žába '+i));
  const other=add('Zahrada');
  const result=gallery.search({query:'žáby'});
  assert.equal(result.total,15);assert.equal(result.photos.length,12);assert.equal(result.truncated,true);
  assert.equal(gallery.navigate('next').id,ids[13]);
  const restored=new Gallery(db);
  assert.equal(restored.current().id,ids[13]);assert.equal(restored.navigate('previous').id,ids[14]);
  const seen=new Set();
  seen.add(restored.navigate('slideshow').id);
  for(let i=1;i<15;i++) seen.add(restored.navigate('next').id);
  assert.deepEqual([...seen].sort(),ids.sort());assert.equal(seen.has(other),false);
  assert.equal(restored.playing,true);restored.navigate('pause');assert.equal(restored.playing,false);
  assert.equal(restored.navigate('latest').id,other);assert.equal(restored.selectionInfo().filtered,false);
  restored.search({query:'žába'});restored.clear();assert.equal(new Gallery(db).selectionInfo().filtered,false);
});
