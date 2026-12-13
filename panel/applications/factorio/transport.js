import {docker,demultiplex} from '../../core/docker.js';
import {HttpError} from '../../common.js';

// Compose platform selection does not propagate to containers created by API.
export function gameContainerRoute(name,platform=process.env.FACTORIO_PLATFORM||'linux/amd64') {
  return '/containers/create?'+new URLSearchParams({name,platform});
}

export async function rcon(command, container=process.env.FACTORIO_CONTAINER||'factorio-server',request=docker) {
  const exec=await request('POST',`/containers/${encodeURIComponent(container)}/exec`,{AttachStdout:true,AttachStderr:true,Cmd:['rcon',command]});
  const output=demultiplex(await request('POST',`/exec/${exec.Id}/start`,{Detach:false,Tty:false},{raw:true,timeout:20000}));
  const state=await request('GET',`/exec/${exec.Id}/json`);
  if(state.ExitCode!==0)throw new HttpError(409,'Factorio is not ready to receive commands.');
  return output.trim();
}

// Only images advertising this protocol accept the two fixed, read-only
// status options. Older wrappers continue to receive single RCON commands.
export async function statusCommands(server, full, query) {
  const commands = full ? ['/players online', '/time', '/seed', '/version'] : ['/players online', '/time'];
  let replies;
  if (server.Config?.Labels?.['io.lobby-goblin.rcon-status'] === '1') {
    replies = JSON.parse(await query(full ? '--lobby-status-full' : '--lobby-status'));
    if (!Array.isArray(replies) || replies.length !== commands.length ||
        !replies.every((value, index) => typeof value === 'string' && (index < 2 || value.trim()))) {
      throw new Error('Incomplete Factorio status response.');
    }
  } else {
    replies = [];
    for (const command of commands) replies.push(await query(command));
  }
  const [output, playtime, seed, version] = replies.map(value => value.trim());
  return {output, playtime, seed, version};
}

// The scheduler can poll for up to two hours. Use a single fresh RCON query
// without a dashboard sample, Docker stats, world scan or cache invalidation.
export async function maintenanceReady(info,query,waitEmpty) {
  if (!(await info()).State.Running) return false;
  const output=await query('/players online');
  if (waitEmpty) return output === 'Online players (0):';
  return /^Online players \(\d+\):(\n|$)/.test(output);
}
