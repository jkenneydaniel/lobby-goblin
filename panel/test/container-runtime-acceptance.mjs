// Invoked only by managed container packages on a disposable engine. No production
// image-policy exception: the fixture publishes into its own loopback registry.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {
  brokerClient,
  brokerSocket,
  brokerToken,
} from '../core/broker-client.js';
import {FleetManager} from '../fleet/manager.js';
import {docker} from '../core/docker.js';
import {selectedApplication} from '../applications/index.js';
const {
  ACCEPTANCE_APPLICATION: application,
  ACCEPTANCE_ENGINE_ID: engine,
  ACCEPTANCE_FLEET: fleet,
  ACCEPTANCE_RUNNER: runner,
  ACCEPTANCE_IMAGE: image,
} = process.env;
assert.equal((await docker('GET', '/info')).ID, engine);
assert.match(fleet, /^[a-f0-9]{32}$/);
assert.equal(runner, 'lobby-goblin-host-' + fleet);
const initial = await docker('GET', '/containers/json?all=1');
assert.ok(
  initial.every(
    (item) =>
      item.Labels['io.lobby-goblin.acceptance'] === 'application-packages',
  ),
);
const broker = brokerClient({
  socketPath: brokerSocket,
  tokenFile: brokerToken,
});
const manager = new FleetManager({
  docker: broker.docker,
  broker,
  brokerVolume: `lobby-goblin-fleet-${fleet}-broker-transport`,
  fleet,
  image,
  hostContainer: runner,
  stateVolume: `lobby-goblin-fleet-${fleet}-state`,
  libraryVolume: `lobby-goblin-fleet-${fleet}-library`,
  root: '/fleet',
  library: '/library',
  bind: '127.0.0.1',
  memoryBudgetGiB: 8,
  gameModules: [selectedApplication(application)],
});
await manager.init();
const pause = () => new Promise((resolve) => setTimeout(resolve, 100));
async function until(fn) {
  for (let attempt = 0; attempt < 900; attempt++) {
    const value = await fn();
    if (value) return value;
    await pause();
  }
  throw Error('Disposable application did not settle.');
}
async function operation(action, input) {
  const job = await manager.submit(action, input);
  const result = await until(() => {
    const current = manager.state.jobs.find((item) => item.id === job.id);
    return current &&
      !manager.active &&
      ['succeeded', 'failed', 'interrupted'].includes(current.state)
      ? current
      : null;
  });
  assert.equal(result.state, 'succeeded', JSON.stringify(result));
  return result;
}
async function child(item, action, params = {}) {
  const job = await manager.request(item, '/jobs', {action, params});
  return settledChild(item, job.id);
}
async function settledChild(item, id) {
  assert.equal(
    typeof id,
    'string',
    'The host must identify its accepted child job.',
  );
  const result = await until(async () => {
    const value = await manager.request(item, '/jobs');
    const current = value.jobs.find((entry) => entry.id === id);
    return !value.active &&
      current &&
      ['succeeded', 'failed', 'interrupted'].includes(current.state)
      ? current
      : null;
  });
  assert.equal(result.state, 'succeeded', JSON.stringify(result));
  return result;
}
const created = await operation('create', {
  game: application,
  name: 'Disposable application',
  memoryGiB: 1,
  cpu: 0.5,
  autoStart: false,
});
const first = manager.server(created.result.serverId);
await settledChild(first, created.target.childJobId);
await until(async () => (await manager.request(first, '/status')).ready);
assert.match(
  await (await fetch(`http://${first.container}:8080/`)).text(),
  application === 'laravel'
    ? /Your application is ready/
    : /All systems operational/,
);
assert.match(first.image, /@sha256:[a-f0-9]{64}$/);
if (application === 'laravel') {
  assert.deepEqual(
    (await manager.request(first, '/services')).services[0].checks,
    {web: true, worker: true, scheduler: true, completed: true},
  );
  const uuid = 'deadbeef-1111-2222-3333-444444444444';
  // The fixture contains no serialized PHP command. Dispatching the
  // original payload instead of a fresh Tick would fail the worker.
  execFileSync('docker', [
    'exec',
    first.container,
    'php',
    '-r',
    `$db=new PDO('sqlite:/data/content/database.sqlite');
     $q=$db->prepare("INSERT INTO failed_jobs (uuid,connection,queue,payload,exception) VALUES (?, 'database', 'default', ?, 'fixture-exception')");
     $q->execute(['${uuid}',json_encode(['displayName'=>'App\\Tick','payload'=>'fixture-private'])]);`,
  ]);
  const failures = () => manager.request(first, '/laravel/failures');
  await until(async () =>
    (await failures()).failed.some((row) => row.uuid === uuid),
  );
  assert.doesNotMatch(JSON.stringify(await failures()), /fixture-/);
  await child(first, 'retry-tick', {uuid, confirm: true});
  const result = await failures();
  assert.equal(result.available, true);
  assert.deepEqual(result.failed, []);
}
execFileSync('docker', [
  'exec',
  first.container,
  ...(application === 'laravel'
    ? [
        'php',
        '-r',
        "mkdir('/data/content/files');file_put_contents('/data/content/files/sentinel.txt','application-owned persistent data');",
      ]
    : [
        'node',
        '-e',
        "const fs=require('node:fs');fs.mkdirSync('/data/nested');fs.writeFileSync('/data/nested/sentinel.txt','application-owned persistent data');",
      ]),
]);
await child(first, 'stop', {confirm: true});
if (application === 'laravel') {
  const preview = await manager.request(first, '/laravel/deployment');
  assert.match(JSON.stringify(preview), /schema 1 → 1/);
  await child(first, 'rotate-key', {confirm: true});
  await child(first, 'site-origin', {
    origin: 'https://starter.example.test',
    confirm: true,
  });
}
const settings = await manager.request(first, '/settings');
await child(first, 'save-settings', {
  revision: settings.revision,
  values: {
    title: 'Disposable status',
    message: 'Persisted through backup and clone.',
  },
});
await child(first, 'start');
if (application === 'laravel')
  assert.ok(
    (await (await fetch(`http://${first.container}:8080/`)).text()).includes(
      '<link rel="canonical" href="https://starter.example.test/">',
    ),
  );
assert.match(
  await (await fetch(`http://${first.container}:8080/`)).text(),
  /Persisted through backup/,
);
await child(first, 'stop', {confirm: true});
const published = await operation('publish', {
  serverId: first.id,
  title: 'Disposable recovery snapshot',
  confirm: true,
});
const cloned = await operation('create', {
  game: application,
  name: 'Disposable clone',
  memoryGiB: 1,
  cpu: 0.5,
  autoStart: false,
  snapshotId: published.result.snapshotId,
});
const second = manager.server(cloned.result.serverId);
await settledChild(second, cloned.target.childJobId);
await until(async () => (await manager.request(second, '/status')).ready);
assert.match(
  await (await fetch(`http://${second.container}:8080/`)).text(),
  /Persisted through backup/,
);
assert.equal(
  execFileSync(
    'docker',
    [
      'exec',
      second.container,
      ...(application === 'laravel'
        ? [
            'php',
            '-r',
            "readfile('/data/content/files/sentinel.txt');file_put_contents('/data/content/files/sentinel.txt',' retained',FILE_APPEND);",
          ]
        : [
            'node',
            '-e',
            "const fs=require('node:fs');process.stdout.write(fs.readFileSync('/data/nested/sentinel.txt','utf8'));fs.appendFileSync('/data/nested/sentinel.txt',' retained');",
          ]),
    ],
    {encoding: 'utf8'},
  ),
  'application-owned persistent data',
);
assert.notEqual(first.volume, second.volume);
assert.notEqual(first.controllerToken, second.controllerToken);
for (const item of [first, second]) {
  const info = await docker('GET', '/containers/' + item.controller + '/json');
  assert.ok(!info.Mounts.some((m) => m.Destination === '/var/run/docker.sock'));
  assert.ok(
    info.HostConfig.Mounts.some(
      (m) =>
        m.Target === '/broker/credential' &&
        m.ReadOnly &&
        m.VolumeOptions.Subpath === 'instances/' + item.id,
    ),
  );
}
execFileSync('docker', [
  'exec',
  second.controller,
  'node',
  '--input-type=module',
  '-e',
  "import assert from 'node:assert/strict';import {brokerClient,brokerSocket,brokerToken} from './core/broker-client.js';const client=brokerClient({socketPath:brokerSocket,tokenFile:brokerToken});await assert.rejects(client.docker('GET','/containers/" +
    first.container +
    "/json'),error=>error.status===409&&error.message==='Container belongs to a different installation.');",
]);
const logs = await manager.request(second, '/logs');
assert.match(
  logs.logs,
  application === 'laravel'
    ? /Laravel web and worker started/
    : /Status page ready/,
);
if (application === 'laravel') {
  const environment = async (item) =>
    JSON.stringify(await manager.request(item, '/laravel/environment'));
  assert.match(await environment(first), /starter\.example\.test/);
  assert.doesNotMatch(await environment(second), /starter\.example\.test/);
  const ticks = async (item) => {
    const html = await (await fetch(`http://${item.container}:8080/`)).text();
    return Number(html.match(/&middot; (\d+)/)?.[1]);
  };
  assert.ok(
    (await ticks(second)) >= 3,
    'The clone must retain both prior starts and run its own job.',
  );
  const keyHash = (item) =>
    execFileSync('docker', [
      'exec',
      item.controller,
      'node',
      '-e',
      "process.stdout.write(require('crypto').createHash('sha256').update(require('fs').readFileSync('/instance/data/instance.key')).digest('hex'))",
    ]);
  assert.ok(
    !keyHash(first).equals(keyHash(second)),
    'The clone must receive an independent key.',
  );
  for (const file of [
    'instance.key',
    'origin.json',
    'retry.json',
    'instance/instance.key',
    'composer.json',
    'database/database.sqlite',
    '.env',
  ]) {
    assert.equal(
      (await fetch(`http://${second.container}:8080/${file}`)).status,
      404,
    );
  }
  // Pause the worker before aging the marker so the next minute's job
  // cannot refresh it during the probe. Terminating the worker must then
  // bring down the whole group (autoStart is false in this fixture).
  execFileSync('docker', [
    'exec',
    second.container,
    'php',
    '-r',
    `foreach (glob('/proc/[0-9]*/cmdline') as $file) {
       $args = explode(chr(0), file_get_contents($file));
       if (array_slice($args, 0, 3) === ['php', 'artisan', 'queue:work']) {
         $pid = (int) basename(dirname($file));
         if (!posix_kill($pid, SIGSTOP)) exit(2);
         touch('storage/framework/completed', time()-120);
         passthru('php health.php', $status);
         posix_kill($pid, SIGTERM);
         posix_kill($pid, SIGCONT);
         exit($status === 1 ? 0 : 3);
       }
     }
     exit(4);`,
  ]);
  await until(
    async () =>
      !(await docker('GET', '/containers/' + second.container + '/json')).State
        .Running,
  );
}
for (const item of [first, second])
  await operation('remove', {
    serverId: item.id,
    name: item.name,
    confirm: true,
  });
console.log(
  JSON.stringify(
    {
      passed: true,
      application,
      transport: 'scoped Docker broker',
      engine,
      pinnedImage: first.image,
      checks: [
        'normal host provisioning through broker',
        'controllers have no daemon socket',
        'sibling access refused',
        'Docker health',
        'HTTP content',
        'stopped configuration',
        'logs',
        'backup',
        'snapshot clone',
        'fresh credentials',
        'owned removal',
      ],
    },
    null,
    2,
  ),
);
