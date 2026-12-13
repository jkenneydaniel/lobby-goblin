import fs from 'node:fs/promises';
import path from 'node:path';
import {assert,readJSON,writeJSON} from '../../common.js';
import {modInventory,assertDependencies} from './upgrade-mods.js';
import {createModStore,realDirectory} from '../../core/mod-store.js';
import {createModDownloads} from '../../core/mod-downloads.js';
import {createModLibrary} from '../../core/mod-library.js';
import {createFactorioCatalog} from './mod-catalog.js';
import {installedRuntime} from './runtime.js';

export function createFactorioModLibrary(ctx,{fetcher=fetch,start,stop}={}){
  const {data,state}=ctx.config,store=createModStore(path.join(data,'mods')),accountFile=path.join(state,'factorio-mod-account.json');
  async function credentials(){await realDirectory(state);const stat=await fs.lstat(accountFile).catch(error=>{if(error.code==='ENOENT')return null;throw error;});assert(!stat||stat.isFile()&&!stat.isSymbolicLink(),'Invalid Factorio account storage.',409);return readJSON(accountFile,null);}
  const assertStopped=async()=>assert(!(await ctx.host.info()).State?.Running,'Stop Factorio before changing mods.',409);
  const adapter={
    game:'factorio',note:'Uses the official Factorio Mod Portal. Changes apply when you start Factorio. Players can synchronize mods when joining.',
    editable:async()=>!(await ctx.host.info()).State?.Running&&!ctx.active&&!ctx.imageMigrationPending&&!ctx.updater.busy,
    store:async()=>store,
    policy:async()=>({running:!!(await ctx.host.info()).State?.Running,hotAvailable:false}),
    reviewMode:async mode=>{assert(mode!=='hot','Factorio requires a restart for mod changes.',409);if(mode==='stopped')await assertStopped();},
    prepare:async mode=>{if(mode!=='restart'||!(await ctx.host.info()).State?.Running)return false;await stop();return true;},
    assertApplying:assertStopped,finish:async mode=>{if(mode==='restart')await start();},
    async accountStatus(){return {connected:!!(await credentials())?.token};},
    async account(body){
      await realDirectory(state);await credentials();
      if(body.disconnect===true){await fs.rm(accountFile,{force:true});return {connected:false};}
      assert(typeof body.username==='string'&&/^[A-Za-z0-9_.-]{1,100}$/.test(body.username)&&typeof body.token==='string'&&/^[A-Za-z0-9_-]{20,256}$/.test(body.token),'Enter your Factorio username and service token.');
      await writeJSON(accountFile,{username:body.username,token:body.token});return {connected:true};
    },
    async inventory(){
      const server=await ctx.host.info(),runtime=await installedRuntime(data,server).catch(error=>{assert(error.code!=='ENOENT','Factorio runtime is not installed yet. Start Factorio to finish installation before using the mod library.',409);throw error;});
      const image=runtime?null:await ctx.docker('GET','/images/'+encodeURIComponent(server.Image||server.Config.Image)+'/json');
      const version=runtime?runtime.softwareVersion:image.Config?.Labels?.['factorio.version']||server.Config.Image.match(/(?:^|:)(\d+\.\d+\.\d+)/)?.[1];assert(/^\d+\.\d+\.\d+$/.test(version||''),'Cannot determine the installed Factorio version.',409);
      return modInventory(await store.list(),version);
    },
    async changes({context,releases,operation,id}){
      const configuration=structuredClone(context.configuration),changes=[];
      const setEnabled=(name,enabled)=>{const found=configuration.mods.find(mod=>mod.name===name);if(found)found.enabled=enabled;else configuration.mods.push({name,enabled});};
      if(operation==='install')for(const release of releases){const previous=context.items.find(item=>item.id===release.id);if(previous&&previous.name!==release.name)changes.push({name:previous.name,data:null});changes.push({name:release.name,data:release.data});setEnabled(release.id,true);}
      else{
        const item=context.items.find(item=>item.id===id);assert(item,'Choose an installed mod.',404);
        setEnabled(id,operation==='enable');if(operation==='remove'){changes.push({name:item.name,data:null});configuration.mods=configuration.mods.filter(mod=>mod.name!==id);}
        const enabled=context.items.filter(item=>item.id!==id?item.enabled:operation==='enable');
        assertDependencies(enabled,context.builtins);
      }
      changes.push({name:'mod-list.json',data:Buffer.from(JSON.stringify(configuration,null,2))});return changes;
    }
  };
  return createModLibrary({state,provider:createFactorioCatalog(createModDownloads(fetcher),{credentials}),adapter,assertStopped,getActive:()=>ctx.active,canPlan:()=>!ctx.active&&!ctx.updater.busy&&!ctx.imageMigrationPending});
}
