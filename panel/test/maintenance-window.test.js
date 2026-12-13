import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {maintenanceWindows} from '../core/maintenance-window.js';
import {planStorageMigration,applyStorageMigration} from '../core/storage/migrations.js';
import {closeStorage} from '../core/storage/selection.js';
import {Operations} from '../core/operations.js';

async function fixture(t,{sqlite=false}={}) {
  const state=await fs.mkdtemp(path.join(os.tmpdir(),'maintenance-window-'));
  t.after(async()=>{if(sqlite)await closeStorage(state);await fs.rm(state,{recursive:true,force:true});});
  if(sqlite)await applyStorageMigration(await planStorageMigration(state,'controller'),{confirm:true,offline:true});
  const actions={restart:{confirmation:true},wipe:{confirmation:true},'save-settings':{confirmation:true}};
  let clock=Date.parse('2026-12-05T20:25:00Z');
  const events=[];
  const f={now:()=>clock,advance:ms=>clock+=ms,events,
    module:{id:'test',contract:{actions}},
    pause:async ms=>{clock+=ms;await f.onPause?.();},
    rule:{players:true,announce:async line=>events.push(line),restartBackup:'online'},
    status:{ready:true,running:true,players:[]},
    game:{status:async()=>f.status,invalidate(){},maintenancePolicy:()=>f.rule,
      validateAction:(_body,options)=>{assert.equal(options.scheduled,true);}},
    ctx:{env:{FLEET_INSTANCE:'a'.repeat(32)},config:{state},backgroundAvailable:true,
      updater:{busy:false},jobs:[],stageMessage:async()=>{},backups:{async create(){events.push('backup');}}},
  };
  const ops=new Operations({getJobs:()=>f.ctx.jobs,setJobs:value=>{f.ctx.jobs=value;},
    getActive:()=>f.ctx.active,setActive:value=>{f.ctx.active=value;},persist:async()=>{}});
  f.ctx.runJob=async(action,params,actor,options)=>{
    const {job}=await ops.reserve({action,actor,input:params,requestId:options.requestId});
    await ops.execute(job,{run:async()=>{
      const completed=await options.window.before(job);
      if(completed)return completed;
      await options.window.guard();
      events.push(action);
      return 'Completed';
    }});
    return job;
  };
  f.input={operation:'schedule',action:'restart',startAt:new Date(clock+60000).toISOString(),
    windowMinutes:30,countdown:0,waitEmpty:false,backup:false,confirm:true};
  f.windows=maintenanceWindows(f);
  f.schedule=updates=>f.windows.mutate({...f.input,...updates},'Owner');
  f.cancel=id=>f.windows.mutate({operation:'cancel',id,confirm:true},'SecondAdmin');
  return f;
}
test('server scheduling accepts one confirmed future window and cancels only its exact ID',async t=>{
  const f=await fixture(t);
  for(const invalid of [{confirm:false},{action:'save-settings'},{action:'toString'},{windowMinutes:-1},
    {countdown:1},{waitEmpty:1},{backup:'true'},{startAt:new Date(f.now()).toISOString()},
    {startAt:new Date(f.now()+31*86400000).toISOString()}])await assert.rejects(f.schedule(invalid));
  const plans=await Promise.allSettled([f.schedule(),f.schedule()]);
  assert.equal(plans.filter(result=>result.status==='fulfilled').length,1);
  const {pending}=await f.windows.read();
  assert.equal(pending.scheduledBy,'Owner');
  await assert.rejects(f.cancel('changed'));
  await f.cancel(pending.id);
  await assert.rejects(f.cancel(pending.id));
  f.advance(61000);
  await f.windows.tick();
  assert.equal((await f.windows.read()).history[0].cancelledBy,'SecondAdmin');
  assert.deepEqual(f.events,[]);
});
for(const sqlite of [false,true])
test('maintenance survives controller restart and dispatches exactly once with the existing lock '+(sqlite?'SQLite':'JSON'),async t=>{
  const f=await fixture(t,{sqlite});
  await f.schedule({backup:true,countdown:60,waitEmpty:true});
  f.windows=maintenanceWindows(f);
  await f.windows.tick();
  assert.equal(f.ctx.jobs.length,0);
  f.advance(61000);
  f.status.players=null;
  await f.windows.tick();
  f.status.players=1;
  await f.windows.tick();
  f.status.players=[];
  f.ctx.backgroundAvailable=false;
  await f.windows.tick();
  assert.equal(f.ctx.jobs.length,0);
  f.ctx.backgroundAvailable=true;
  f.onPause=()=>assert.equal(f.ctx.active.actor,'maintenance window');
  await Promise.all([f.windows.tick(),f.windows.tick()]);
  assert.deepEqual(f.events,['Scheduled maintenance in 60 seconds.','Scheduled maintenance in 10 seconds.','backup','restart']);
  assert.equal(f.ctx.jobs.length,1);
  f.windows=maintenanceWindows(f);
  await f.windows.tick();
  await f.windows.tick();
  const state=await f.windows.read();
  assert.equal(state.pending,null);
  assert.equal(state.history[0].jobId,f.ctx.jobs[0].id);
  assert.equal(state.history[0].state,'succeeded');
  assert.equal(f.ctx.jobs.length,1);
});
test('no job replay after reservation failure or a crash between a claim and reservation',async t=>{
  const f=await fixture(t);
  let attempts=0;
  f.ctx.runJob=async()=>{attempts++;throw Error('Lost reservation');};
  await f.schedule();
  f.advance(61000);
  await f.windows.tick();
  f.windows=maintenanceWindows(f);
  await f.windows.tick();
  await f.windows.tick();
  assert.equal(attempts,1);
  assert.equal((await f.windows.read()).history[0].state,'interrupted');
});
test('cancellation during countdown suppresses backups and restarts',async t=>{
  const f=await fixture(t);
  const plan=await f.schedule({countdown:300,backup:true});
  f.onPause=()=>f.cancel(plan.id);
  f.advance(61000);
  await f.windows.tick();
  assert.deepEqual(f.events,['Scheduled maintenance in 300 seconds.']);
  assert.equal((await f.windows.read()).history[0].state,'cancelled');
});
test('insufficient countdown time expires a plan without any action',async t=>{
  const f=await fixture(t);
  await f.schedule({countdown:60});
  f.advance(30*60000+1);
  await f.windows.tick();
  assert.equal((await f.windows.read()).history[0].state,'expired');
  assert.deepEqual(f.events,[]);
});
test('a player joining during backup or an unsuccessful backup prevents restart',async t=>{
  for(const fail of [false,true]) {
    const f=await fixture(t);
    await f.schedule({backup:true,waitEmpty:true});
    f.ctx.backups.create=async()=>{if(fail)throw Error('Backup not verified');f.status.players=1;};
    f.advance(61000);
    await f.windows.tick();
    await f.windows.tick();
    assert.equal((await f.windows.read()).history[0].state,'failed');
    assert.deepEqual(f.events,[]);
  }
});
test('a stop-copy-resume backup constitutes the restart and cannot cause another shutdown',async t=>{
  const f=await fixture(t);
  f.rule.restartBackup='cycle';
  await f.schedule({backup:true});
  f.advance(61000);
  await f.windows.tick();
  assert.deepEqual(f.events,['backup']);
  assert.equal(f.ctx.jobs[0].state,'succeeded');
});
test('game-specific reviewed actions stay pinned and reject changed targets',async t=>{
  const f=await fixture(t);
  let review='a'.repeat(64);
  f.rule.actions={wipe:async()=>({params:{review,confirm:true,mode:'map'},label:'Retire map'})};
  await assert.rejects(f.schedule({action:'wipe',params:{review:'b'.repeat(64)}}));
  await assert.rejects(f.schedule({action:'wipe',params:{review},backup:true}));
  await f.schedule({action:'wipe',params:{review}});
  review='c'.repeat(64);
  f.advance(61000);
  await f.windows.tick();
  assert.deepEqual(f.events,[]);
  assert.equal(f.ctx.jobs[0].state,'failed');
});
test('a host outage still permits viewing and cancelling a pending window',async t=>{
  const f=await fixture(t);
  const pending=await f.schedule();
  f.game.maintenancePolicy=async()=>{throw Error('Offline');};
  assert.equal((await f.windows.read()).pending.id,pending.id);
  await f.cancel(pending.id);
  const result=await f.windows.read();
  assert.equal(result.history[0].state,'cancelled');
  assert.equal(result.options.unavailable,true);
});
test('an installation cannot run another instance’s pending window',async t=>{
  const f=await fixture(t);
  await f.schedule();
  f.ctx.env.FLEET_INSTANCE='b'.repeat(32);
  f.windows=maintenanceWindows(f);
  f.advance(61000);
  await assert.rejects(f.windows.tick(),/installation/);
  assert.deepEqual(f.events,[]);
  assert.equal(f.ctx.jobs.length,0);
});
test('a stopped server cannot be started by restart and expires without reserving a job',async t=>{
  const f=await fixture(t);
  await f.schedule();
  f.status={running:false,ready:false};
  f.advance(61000);
  await f.windows.tick();
  assert.equal((await f.windows.read()).pending.state,'waiting');
  f.advance(30*60000);
  await f.windows.tick();
  assert.equal((await f.windows.read()).history[0].state,'expired');
  assert.equal(f.ctx.jobs.length,0);
});
test('a review-bound action can target a stopped installation only on explicit adapter approval',async t=>{
  const f=await fixture(t);
  f.status={running:false,ready:false};
  const params={review:'c'.repeat(64),confirm:true,mode:'map'};
  f.rule.actions={wipe:async()=>({params,label:'Retire map',allowStopped:true})};
  await f.schedule({action:'wipe',params});
  f.advance(61000);
  await f.windows.tick();
  assert.deepEqual(f.events,['wipe']);
});
