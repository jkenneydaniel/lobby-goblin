// Native CI is limited to the pre-consent path. No network or volume mounts.
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {promisify} from 'node:util';
import {validateAcceptanceImage} from '../../../test/image-acceptance-target.js';

const run = promisify(execFile);
const engine = process.env.LOBBY_DISPOSABLE_ENGINE_ID;
assert(
  engine || process.env.GITHUB_ACTIONS === 'true',
  'Use a disposable engine.',
);
if (engine) {
  const {stdout} = await run('docker', ['info', '--format', '{{json .ID}}']);
  assert.equal(JSON.parse(stdout), engine);
}
const {repository, tag} = JSON.parse(
  await readFile(new URL('image.json', import.meta.url)),
);
const target = repository + ':' + tag;
const {stdout} = await run('docker', ['image', 'inspect', target]);
const [image] = JSON.parse(stdout);
validateAcceptanceImage('minecraft-java', target, image.Id, image);
assert.equal(image.Config.User, '1000:0');
assert.deepEqual(Object.keys(image.Config.ExposedPorts), ['25565/tcp']);
assert.equal(image.Config.Healthcheck.Test.at(-1), 'health');
await assert.rejects(
  run(
    'docker',
    [
      'run',
      '--rm',
      '--pull',
      'never',
      '--network',
      'none',
      '--cap-drop',
      'ALL',
      '--security-opt',
      'no-new-privileges:true',
      image.Id,
    ],
    {timeout: 30000},
  ),
  (error) =>
    error.code === 1 &&
    error.stderr.includes(
      'An administrator must accept the Minecraft EULA for this release.',
    ),
);
console.log(
  'The launcher rejected an unapproved installation without network access.',
);
