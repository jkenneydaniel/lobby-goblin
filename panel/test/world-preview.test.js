import test from 'node:test';
import assert from 'node:assert/strict';
import {WorldPreviews,previewKey} from '../applications/factorio/world-preview.js';
const png=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.alloc(24)]);
const input=(seed=123)=>({configuration:{map_gen_settings:{width:0,height:0,autoplace_controls:{coal:{size:1}}},map_settings:{pollution:{enabled:true}}},seed,image:'factorio:2.0.77'});
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test('preview fingerprints ignore gameplay-only settings, pin seed/image, and canonicalize key order',()=>{
  const a=input(),b=input();b.configuration.map_settings.pollution.enabled=false;assert.equal(previewKey(a.configuration,a.seed,a.image),previewKey(b.configuration,b.seed,b.image));
  b.configuration.map_gen_settings={autoplace_controls:{coal:{size:1}},height:0,width:0};assert.equal(previewKey(a.configuration,a.seed,a.image),previewKey(b.configuration,b.seed,b.image));
  assert.notEqual(previewKey(a.configuration,1,a.image),previewKey(a.configuration,2,a.image));assert.notEqual(previewKey(a.configuration,1,a.image),previewKey(a.configuration,1,'another-image'));
});
test('preview queue renders once, coalesces slider changes, caches results and isolates accounts',async()=>{
  let release;const seen=[];const previews=new WorldPreviews({render:async value=>{seen.push(value.seed);if(seen.length===1)await new Promise(resolve=>{release=resolve;});return png;}});
  const first=previews.request('alice',input(1));assert.equal(first.state,'rendering');previews.request('alice',input(2));const latest=previews.request('alice',input(3));assert.equal(latest.state,'queued');assert.deepEqual(seen,[1]);
  release();await flush();await previews.waitIdle();await flush();assert.deepEqual(seen,[1,3]);assert.equal(previews.status('alice').state,'ready');assert.equal(previews.image('alice',latest.id),png);assert.throws(()=>previews.image('bob',latest.id),/no longer current/);
  assert.equal(previews.request('bob',input(3)).state,'ready');assert.deepEqual(seen,[1,3]);assert.throws(()=>previews.image('alice',first.id),/no longer current/);
});
test('busy world operations defer previews, failures retry, and preview cache expires',async()=>{
  let busy=true,fail=true,now=100;const previews=new WorldPreviews({canRun:()=>!busy,now:()=>now,ttl:100,render:async()=>{if(fail)throw new Error('bad terrain');return png;}});
  assert.equal(previews.request('alice',input()).state,'queued');busy=false;await previews.tick();assert.equal(previews.status('alice').state,'error');fail=false;previews.request('alice',input());await flush();await previews.waitIdle();assert.equal(previews.status('alice').state,'ready');now+=101;assert.equal(previews.status('alice').state,'idle');
});

test('returning to a rendering draft receives its completion and reuses it for other waiting accounts',async()=>{
  let finish,now=0;
  const renders=[];
  const previews=new WorldPreviews({now:()=>now,render:async draft=>{
    renders.push(draft.seed);
    return new Promise(resolve=>{finish=resolve;});
  }});
  previews.request('alice',input(1));now+=200;
  previews.request('alice',input(2));
  assert.equal(previews.request('alice',input(1)).elapsedMs,200);
  previews.request('bob',input(1));now+=300;
  finish(png);await flush();
  assert.deepEqual(renders,[1]);
  assert.equal(previews.status('alice').state,'ready');
  assert.equal(previews.status('alice').elapsedMs,500);
  assert.equal(previews.status('bob').cached,true);
  assert.equal(previews.request('alice',input(1)).cached,true);
  assert.equal(previews.status('alice').elapsedMs,0);
});
test('preview cost separates queue time, rendering and cached previews',async()=>{
  let now=0,blocked=true;
  const previews=new WorldPreviews({now:()=>now,canRun:()=>!blocked,render:async()=>{now+=400;return png;}});
  previews.request('alice',input(1)); now+=1300;
  assert.equal(previews.status('alice').elapsedMs,1300);
  blocked=false;
  await previews.tick();
  assert.equal(previews.status('alice').elapsedMs,400);
  assert.equal(previews.request('bob',input(1)).cached,true);
  assert.equal(previews.status('bob').elapsedMs,0);
});
