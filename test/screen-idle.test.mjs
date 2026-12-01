import test from 'node:test';
import assert from 'node:assert/strict';
import {ScreenIdle} from '../public/screen-idle.js';

test('idle panels return after a minute, renewed by interaction and held during speech or work',()=>{
  let now=0,returns=0;
  const idle=new ScreenIdle(()=>returns++,()=>now);
  idle.update('panel');now=59000;idle.update('panel');assert.equal(returns,0);
  idle.activity();now=118000;idle.update('panel');assert.equal(returns,0);
  now=119000;idle.update('panel',{busy:true});now=178000;idle.update('panel');assert.equal(returns,0);
  now=179000;idle.update('panel');assert.equal(returns,1);
  idle.update(null);now+=60000;idle.update(null);assert.equal(returns,1);
});

test('slideshow frames never renew the half-hour limit; interaction and pausing change the deadline',()=>{
  let now=0,returns=0;
  const idle=new ScreenIdle(()=>returns++,()=>now);
  idle.update('slideshow');
  for(now=15000;now<1800000;now+=15000)idle.update('slideshow');
  assert.equal(returns,0);idle.update('slideshow');assert.equal(returns,1);
  idle.update('slideshow');now+=1790000;idle.activity();now+=20000;idle.update('slideshow');assert.equal(returns,1);
  idle.update('panel');now+=59999;idle.update('panel');assert.equal(returns,1);
  now++;idle.update('panel');assert.equal(returns,2);
});

test('a background window cannot close the active screen, and returning gives time to read',()=>{
  let now=0,returns=0;
  const idle=new ScreenIdle(()=>returns++,()=>now);
  idle.update('panel');now=120000;idle.update('panel',{hidden:true});
  now=121000;idle.update('panel');assert.equal(returns,0);
  now=180000;idle.update('panel');assert.equal(returns,1);
});
