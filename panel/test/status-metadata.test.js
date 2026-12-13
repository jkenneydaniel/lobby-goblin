import test from 'node:test';
import assert from 'node:assert/strict';
import {StatusCache} from '../applications/factorio/status-metadata.js';
import {maintenanceReady,statusCommands} from '../applications/factorio/transport.js';

const server = {Id:'fixture',Image:'sha256:fixture',State:{StartedAt:'first-start'}};
const batch = {...server, Config:{Labels:{'io.lobby-goblin.rcon-status':'1'}}};

test('live queries stay fresh and metadata expires by time, process, image, world or invalidation',async()=>{
  let now=0, current=server, world='A.zip', ready=true;
  const calls=[];
  const cache=new StatusCache(async telemetry=>({ready,...await telemetry(current,world)}),
    async (_,full)=>{calls.push(full);return full?{seed:'123',version:'2.0.77'}:{};},()=>now);
  const sample=async()=>{const value=await cache.get();assert.equal(value.seed,'123');assert.equal(value.version,'2.0.77');};
  await sample();now=2999;await sample();now=3000;await sample();
  now=13000;assert.equal(cache.recent(),null);now=30000;await sample();
  current={...server,State:{StartedAt:'second-start'}};now+=3000;await sample();
  current={...current,Image:'other'};now+=3000;await sample();
  current={...current,Id:'replacement'};now+=3000;await sample();
  world='B.zip';now+=3000;await sample();
  cache.clear();assert.equal(cache.recent(),null);await sample();
  ready=false;now+=3000;await sample();ready=true;now+=3000;await sample();
  assert.deepEqual(calls,[true,false,true,true,true,true,true,true,false,true]);
});

test('failed reads are retried and a delayed old generation cannot replace a newer sample',async()=>{
  let now=0, calls=0, release;
  const cache=new StatusCache(async telemetry=>({ready:true,...await telemetry(server,'A.zip')}),
    async (_,full)=>{
      calls++;
      if(calls===1)throw Error('offline');
      if(calls===2)return new Promise(resolve=>release=()=>resolve({seed:'old'}));
      if(calls===3)return {seed:'new'};
      assert.equal(full,false);
      return {};
    },()=>now);
  await assert.rejects(cache.get(),/offline/);
  const old=cache.get();
  const shared=cache.get();
  assert.equal(calls,2);
  cache.clear();
  assert.equal((await cache.get()).seed,'new');
  release();
  assert.equal((await old).seed,'old');
  assert.deepEqual(await shared,await old);
  assert.equal(cache.recent().seed,'new');
  now+=3000;
  assert.equal((await cache.get()).seed,'new');
});

test('only advertised status protocol uses batched RCON, with strict response shape',async()=>{
  const calls=[];
  const query=async command=>{calls.push(command);return command;};
  await statusCommands(server,true,query);
  await statusCommands(server,false,query);
  assert.deepEqual(calls,['/players online','/time','/seed','/version','/players online','/time']);
  const run=async command=>{
    calls.push(command);
    return JSON.stringify(command==='--lobby-status-full'?['online',' 1h ','123','2.0.77']:['online','2h']);
  };
  assert.deepEqual(await statusCommands(batch,true,run),{output:'online',playtime:'1h',seed:'123',version:'2.0.77'});
  assert.equal((await statusCommands(batch,false,run)).playtime,'2h');
  assert.deepEqual(calls.slice(-2),['--lobby-status-full','--lobby-status']);
  assert.equal((await statusCommands(batch,false,async()=>'["","1h"]')).output,'');
  await assert.rejects(statusCommands(batch,true,async()=>'["players","time","","version"]'));
  for(const body of ['invalid','null','["players"]','["a",1]','["a","b","c"]'])
    await assert.rejects(statusCommands(batch,false,async()=>body));
});

test('maintenance checks a fresh player response without scanning logs or accepting an unknown count as empty',async()=>{
  const info=async()=>({State:{Running:true}});
  assert.equal(await maintenanceReady(async()=>({State:{Running:false}}),assert.fail,false),false);
  for(const value of ['','error','0','Online players (0):\n  Name (online)','Online players (1):\n  Name (online)'])
    assert.equal(await maintenanceReady(info,async()=>value,true),false);
  assert.equal(await maintenanceReady(info,async command=>{assert.equal(command,'/players online');return 'Online players (0):';},true),true);
  assert.equal(await maintenanceReady(info,async()=> 'Online players (1):\n  Name (online)',false),true);
});
