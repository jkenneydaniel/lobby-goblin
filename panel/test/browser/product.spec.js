import {closeFleetMenu, followPanelLink, openFleetMenu, signOutOfPanel} from './fleet-navigation.js';
import {test as base, expect} from '@playwright/test';
import {scope, origins} from './playwright.config.js';
import {trackPageRoutes} from './route-drain.js';
import {
  emptySetups,
  changeSetups,
} from '../../applications/factorio/world-setups.js';

// Every browser starts with a new cookie/storage context. Block external traffic
// so a fixture regression cannot turn a test into a real host operation.
const test = base.extend({
  page: async ({page}, use) => {
    const routes = trackPageRoutes(page);
    const errors = [],
      external = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.context().route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (Object.values(origins).includes(url.origin)) return route.continue();
      external.push(url.origin);
      return route.abort();
    });
    // Unregistering first can make Playwright continue another pending route.
    try { await use(page); }
    finally { await routes.dispose(); }
    expect(errors, 'Uncaught browser errors').toEqual([]);
    expect(external, 'Unexpected external requests').toEqual([]);
  },
});
async function mySignIn(page) {
  await openFleetMenu(page);
  await page.getByRole('link',{name:'My sign-in'}).click();
}
const nav = (page) => page.getByRole('navigation', {name: /navigation/});

async function softwareFixture(page, {phase = 'ready', framework = 'none', expired = false, running = false} = {}) {
  const selection = build => ({format: 1, provider: 'steamcmd', application: 'rust', softwareVersion: build, channel: 'public', platform: 'linux/amd64', artifacts: [{id: '258551', version: '12345678901234567890'}]});
  const state = {
    managed: true, source: 'Valve SteamCMD · public branch · exact recorded build', framework,
    installation: {version: phase === 'initial' ? null : '123', phase: phase === 'initial' ? 'uninstalled' : 'complete', recoveryRequired: false},
    change: {pending: phase === 'recovery', kind: 'software', phase: 'activating-software', previousFramework: framework},
    updates: {available: false, pending: false}, activeJob: null,
  };
  const jobs = [], submissions = [];
  await page.route('**/api/status', async route => {const response = await route.fetch(); await route.fulfill({json: {...await response.json(), running, activeJob: null}});});
  await page.route('**/api/software-setup', route => route.fulfill({json: state}));
  await page.route('**/api/software-change', route => route.fulfill({json: {phase: state.change.phase, review: 'a'.repeat(64)}}));
  await page.route(/\/api\/jobs(?:\?.*)?$/, async route => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON(); submissions.push(body);
      if (body.action.startsWith('software-check')) {
        state.updates = {available: true, phase: 'reviewed', id: '12345678-1234-1234-1234-123456789012', current: selection('123'), target: selection('124'), framework, frameworkVersion: 'reviewed-framework', updateAvailable: true, expires: new Date(Date.now() + (expired ? -60000 : 900000)).toISOString()};
      } else if (body.action.startsWith('software-recover')) state.change.pending = false;
      else if (body.action.startsWith('software-update')) {state.installation.version = '124'; state.updates.phase = 'complete'; state.updates.updateAvailable = false;}
      const job = {id: 'software-fixture-' + jobs.length, action: body.action, state: 'succeeded', message: 'Fixture completed', started: new Date().toISOString(), actor: 'admin'};
      jobs.unshift(job); return route.fulfill({status: 202, json: job});
    }
    return route.fulfill({json: {jobs, active: null, recoveryRequired: !!state.blocked}});
  });
  return {state, submissions};
}

test('Rust software reviews an exact modded build, confirms downtime and applies only its plan', async ({page}, info) => {
  const fixture = await softwareFixture(page, {framework: 'carbon'});
  await login(page, 'rust'); await page.goto(origins.rust + '/#software');
  await expect(page.getByRole('heading', {name: 'Rust software', exact: true})).toBeVisible();
  expect(fixture.submissions.map(({action, params}) => ({action, params}))).toEqual([]);
  await page.getByRole('button', {name: 'Check Steam updates', exact: true}).click();
  await expect(page.locator('[data-selection]')).toContainText('124');
  await page.getByRole('button', {name: 'Apply reviewed update', exact: true}).click();
  await expect(page.getByRole('dialog')).toContainText('earlier world');
  await expect(page.getByRole('dialog')).toContainText('124');
  await page.getByRole('dialog').getByRole('button', {name: 'Apply update', exact: true}).click();
  await expect(page.locator('[data-version]')).toHaveText('124');
  expect(fixture.submissions.map(({action, params}) => ({action, params}))).toEqual([{action: 'software-check-modded', params: {}}, {action: 'software-update-modded', params: {planId: '12345678-1234-1234-1234-123456789012', confirm: true}}]);
  await page.evaluate(() => globalThis.scrollTo(0, 0));
  await page.screenshot({path: info.outputPath('rust-software-updated.png'), fullPage: true});
});

test('Rust software expires reviews and never replays work after session expiry', async ({page}) => {
  const fixture = await softwareFixture(page, {expired: true});
  await login(page, 'rust'); await page.goto(origins.rust + '/#software');
  await page.getByRole('button', {name: 'Check Steam updates', exact: true}).click();
  await expect(page.getByRole('button', {name: 'Apply reviewed update', exact: true})).toBeDisabled();
  await expect(page.locator('[data-expiry]')).toContainText('expired');
  await page.context().clearCookies();
  // Metadata fixtures must allow the real auth endpoint to expire the session.
  await page.unroute('**/api/software-setup');
  await page.getByRole('button', {name: 'Refresh status', exact: true}).click();
  await expect(page.getByRole('button', {name: 'Sign in', exact: true})).toBeVisible();
  expect(fixture.submissions).toHaveLength(1);
});

test('Rust software recovery requires an inspection and confirms paired world restoration', async ({page}, info) => {
  const fixture = await softwareFixture(page, {phase: 'recovery', framework: 'oxide'});
  await login(page, 'rust'); await page.goto(origins.rust + '/#software');
  const recover = page.getByRole('button', {name: 'Recover inspected state', exact: true});
  await expect(recover).toBeDisabled();
  await page.getByRole('button', {name: 'Inspect recovery', exact: true}).click();
  await expect(recover).toBeEnabled();
  await page.evaluate(() => globalThis.scrollTo(0, 0));
  await page.screenshot({path: info.outputPath('rust-software-recovery.png'), fullPage: true});
  await recover.click();
  await expect(page.getByRole('dialog')).toContainText('matching earlier world');
  await page.getByRole('dialog').getByRole('button', {name: 'Recover state', exact: true}).click();
  await expect(page.locator('[data-recovery]')).toBeHidden();
  expect(fixture.submissions.map(({action, params}) => ({action, params}))).toEqual([{action: 'software-recover-modded', params: {review: 'a'.repeat(64), confirm: true}}]);
});

test('Rust map wipe requires a reviewed policy, cancellation submits nothing, and confirmation schedules a window', async ({page}) => {
  const requests = [];
  await page.route('**/api/maintenance', route => {
    if (route.request().method() !== 'POST') return route.fallback();
    requests.push(route.request().postDataJSON());
    return route.fulfill({json: {}});
  });
  await login(page, 'rust');
  await page.goto(origins.rust + '/#software');
  await page.getByText('Schedule a map wipe', {exact:true}).click();
  const form = page.locator('[data-wipe-form]');
  const tomorrow = new Date(Date.now() + 86400000);
  await form.locator('[name=time]').fill(new Date(tomorrow.getTime() - tomorrow.getTimezoneOffset() * 60000).toISOString().slice(0,16));
  await form.locator('[name=waitEmpty]').uncheck();
  await form.getByRole('button', {name:'Review map wipe'}).click();
  const review = page.getByRole('dialog');
  await expect(review).toContainText('keep blueprints');
  await review.getByRole('button', {name:'Cancel',exact:true}).click();
  expect(requests).toEqual([]);
  await form.locator('[name=mode]').selectOption('map-blueprints');
  await form.getByRole('button', {name:'Review map wipe'}).click();
  await expect(review).toContainText('player.blueprints.5.db');
  await review.getByRole('button', {name:'Schedule wipe'}).click();
  await expect(page.locator('[data-wipe-note]')).toContainText('Wipe scheduled');
  expect(requests).toEqual([{
    operation:'schedule',action:'wipe',confirm:true,backup:false,countdown:0,waitEmpty:false,windowMinutes:30,
    startAt:expect.any(String),params:{mode:'map-blueprints',review:expect.stringMatching(/^[0-9a-f]{64}$/)},
  }]);
});

test('Rust legacy software is explained and remains inaccessible to viewers', async ({page}) => {
  await login(page, 'rust'); await page.goto(origins.rust + '/#software');
  await expect(page.locator('[data-source]')).toContainText('not converted automatically');
  await expect(page.getByRole('button', {name: 'Check Steam updates', exact: true})).toBeHidden();
  await page.context().clearCookies(); await login(page, 'rust', 'viewer');
  await openFleetMenu(page);
  await expect(nav(page).getByRole('link', {name: 'Software', exact: true})).toBeHidden();
  await closeFleetMenu(page);
  expect((await page.request.get(origins.rust + '/api/software-setup')).status()).toBe(403);
});

test('Rust initial setup is explicit and image-only access cannot operate or recover modded servers', async ({page}) => {
  const fixture = await softwareFixture(page, {phase: 'initial'});
  await login(page, 'rust'); await page.goto(origins.rust + '/#software');
  await expect(page.locator('[data-version]')).toHaveText('Not installed yet');
  expect(fixture.submissions).toHaveLength(0);
  await expect(page.getByRole('button', {name: 'Check Steam updates', exact: true})).toBeDisabled();
  await page.getByRole('button', {name: 'Prepare and start Rust', exact: true}).click();
  await expect.poll(() => fixture.submissions.length).toBe(1);
  expect(fixture.submissions[0]).toMatchObject({action: 'start', params: {}});
  fixture.state.installation.version = '123'; fixture.state.framework = 'carbon'; fixture.state.change.pending = true;
  await page.context().clearCookies(); await login(page, 'rust', 'software'); await page.goto(origins.rust + '/#software');
  await expect(page.getByRole('heading', {name: 'Rust software', exact: true})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Start Rust', exact: true})).toBeDisabled();
  await expect(page.getByRole('button', {name: 'Check Steam updates', exact: true})).toBeDisabled();
  await expect(page.getByRole('button', {name: 'Inspect recovery', exact: true})).toBeDisabled();
});

test('Rust changed recovery observations require another inspection and are never automatically retried', async ({page}) => {
  const fixture = await softwareFixture(page, {phase: 'recovery'});
  await login(page, 'rust'); await page.goto(origins.rust + '/#software');
  await page.getByRole('button', {name: 'Inspect recovery', exact: true}).click();
  await page.route('**/api/jobs', route => route.request().method() === 'POST' ? route.fulfill({status: 409, json: {error: 'Rust recovery observations changed. Inspect again.'}}) : route.fallback());
  await page.getByRole('button', {name: 'Recover inspected state', exact: true}).click();
  await page.getByRole('dialog').getByRole('button', {name: 'Recover state', exact: true}).click();
  await expect(page.locator('[data-error]')).toContainText('Inspect again');
  await expect(page.getByRole('button', {name: 'Recover inspected state', exact: true})).toBeDisabled();
  expect(fixture.submissions).toHaveLength(0);
});

test('running Rust recovery follows the backend metadata-only decision', async ({page}) => {
  const fixture = await softwareFixture(page, {phase: 'recovery', running: true});
  fixture.state.change.phase = 'checking-software'; fixture.state.change.metadataOnlyRecovery = true;
  await login(page, 'rust'); await page.goto(origins.rust + '/#software');
  await page.getByRole('button', {name: 'Inspect recovery', exact: true}).click();
  await expect(page.getByRole('button', {name: 'Recover inspected state', exact: true})).toBeEnabled();
  await expect(page.locator('[data-recovery-note]')).toContainText('does not stop Rust');
  await expect(page.getByRole('button', {name: 'Check Steam updates', exact: true})).toBeDisabled();
  fixture.state.change.metadataOnlyRecovery = false;
  await page.getByRole('button', {name: 'Refresh status', exact: true}).click();
  await page.getByRole('button', {name: 'Inspect recovery', exact: true}).click();
  await expect(page.getByRole('button', {name: 'Recover inspected state', exact: true})).toBeDisabled();
  await expect(page.locator('[data-recovery-note]')).not.toContainText('does not stop Rust');
  fixture.state.change.phase = 'reviewed';
  await page.getByRole('button', {name: 'Refresh status', exact: true}).click();
  await page.getByRole('button', {name: 'Inspect recovery', exact: true}).click();
  await expect(page.getByRole('button', {name: 'Recover inspected state', exact: true})).toBeDisabled();
  expect(fixture.submissions).toHaveLength(0);
});

test('software metadata access alone loads without fetching forbidden server status or offering unmonitored jobs', async ({page}) => {
  const fixture = await softwareFixture(page);
  let statusReads = 0;
  page.on('request', request => {if (request.url().endsWith('/api/status')) statusReads++;});
  await login(page, 'rust', 'software-only'); await page.goto(origins.rust + '/#software');
  await expect(page.locator('[data-version]')).toHaveText('123');
  await expect(page.locator('[data-access-note]')).toContainText('Server status access is required');
  await expect(page.getByRole('button', {name: 'Check Steam updates', exact: true})).toBeDisabled();
  await expect(page.getByRole('button', {name: 'Start Rust', exact: true})).toBeDisabled();
  expect(statusReads).toBe(0); expect(fixture.submissions).toHaveLength(0);
  fixture.state.blocked = true; fixture.state.change.pending = true;
  await page.context().clearCookies(); await login(page, 'rust', 'software'); await page.goto(origins.rust + '/#software');
  await expect(page.locator('[data-operation-access]')).toContainText('An administrator must review');
  await expect(page.locator('[data-operations]')).toBeHidden();
  await expect(page.getByRole('button', {name: 'Recover inspected state', exact: true})).toBeDisabled();
});

test('runtime snapshot creation sends its disabled installation selector directly to the host', async ({page}) => {
  await page.route('**/api/snapshots', async route => {const response = await route.fetch(), data = await response.json(); data.snapshots = data.snapshots.map(item => ({...item, image: 'ghcr.io/jkenneydaniel/factorio-server:runtime-fc.1'})); await route.fulfill({json: data});});
  const created = [], preflights = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.endsWith('/creation-preflight'))
      preflights.push(request.url());
  });
  await page.route('**/api/servers', async route => {if (route.request().method() !== 'POST') return route.continue(); created.push(route.request().postDataJSON()); return route.fulfill({status: 202, json: {id: 'copied-runtime', state: 'queued'}});});
  await login(page, 'fleet', 'Preview');
  await expect(page.getByRole('rowheader', {name: 'Friday factory', exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'Create server', exact: true}).click();
  const form = page.locator('#create'); await form.locator('[name=name]').fill('Runtime copy');
  await form.locator('[name=snapshotId]').selectOption('f'.repeat(32));
  await expect(form.locator('[name=softwareMode]')).toBeDisabled();
  await expect(form.locator('[name=softwareMode]')).toHaveValue('runtime');
  await page.locator('#create-submit').click(); await expect.poll(() => created.length).toBe(1);
  expect(preflights).toEqual([]);
  expect(created[0]).toMatchObject({softwareMode: 'runtime', snapshotId: 'f'.repeat(32)});
});

test('a late creation response leaves a reopened dialog alone', async ({page}) => {
  let release;
  const pending = new Promise(resolve => {release = resolve;});
  await page.route('**/api/servers', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    await pending;
    await route.fulfill({status: 202, json: {id: 'created-server', state: 'queued'}});
  });
  const open = page.getByRole('button', {name: 'Create server', exact: true});
  const submit = page.locator('#create-submit');
  const dialog = page.locator('#create-dialog');
  const name = dialog.locator('[name=name]');
  await login(page, 'fleet', 'Preview');
  await open.click(); await name.fill('First server');
  const posted = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/api/servers'));
  try {
    await submit.click(); await posted;
    await expect(submit).toBeDisabled();
    await dialog.getByRole('button', {name: 'Close', exact: true}).click();
    await open.click(); await name.fill('Another server');
    const replied = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/api/servers'));
    release(); await (await replied).finished();
    await page.evaluate(() => new Promise(resolve => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve))));
    await expect(dialog).toBeVisible();
    await expect(name).toHaveValue('Another server');
    await expect(submit).toBeEnabled();
  } finally {release();}
});
test('Factorio historical selection warns before a downgrade and never submits unlisted search text',async({page})=>{
  await page.route('**/api/status',async route=>{const response=await route.fetch();await route.fulfill({json:{...await response.json(),version:'Version: 2.1.23 (build 80123, linux64, headless)',software:{mode:'runtime',provider:'factorio-headless'},image:'ghcr.io/jkenneydaniel/factorio-server:runtime-fc.1'}});});
  await page.route('**/api/application-releases',route=>route.fulfill({json:{game:'factorio',stable:'2.1.23',choices:[{kind:'software',version:'2.1.23',channel:'stable'},{kind:'software',version:'2.0.77',channel:'archived'}]}}));
  const submissions=[];await page.route('**/api/jobs',route=>{if(route.request().method()==='POST')submissions.push(route.request().postDataJSON());return route.continue();});
  await factorio(page,'#settings/updates');
  const picker=page.getByRole('combobox',{name:'Factorio version',exact:true});
  await expect(picker).toHaveAttribute('aria-autocomplete','list');
  await expect(picker).toHaveValue('2.1.23');
  await picker.fill('2.0.999');await page.locator('#software-update-form').evaluate(form=>form.requestSubmit());
  await expect(page.getByRole('dialog')).toHaveCount(0);expect(submissions).toEqual([]);
  await picker.fill('2.0.77');await picker.press('Enter');
  await page.route('**/api/upgrade-mods?version=2.0.77',route=>route.fulfill({status:409,json:{error:'Enabled mods cannot load on this release.'}}),{times:1});
  const review=page.getByRole('button',{name:'Review software update',exact:true});
  await review.click();
  await expect(page.getByText('Enabled mods cannot load on this release.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);expect(submissions).toEqual([]);
  await review.click();
  await expect(page.getByRole('dialog')).toContainText('enabled mods checked');
  await expect(page.getByRole('dialog')).toContainText('older release');
  await expect(page.getByRole('dialog')).toContainText('may not load');
  await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();expect(submissions).toEqual([]);
});
for(const recovery of [false,true])test('Factorio runtime software '+(recovery?'recovery restores the paired backup':'selection reviews an explicit version') ,async({page},testInfo)=>{
  let recoveryState=recovery;
  await page.route('**/api/status',async route=>{const response=await route.fetch();await route.fulfill({json:{...await response.json(),version:'Version: 2.0.77',software:{mode:'runtime',provider:'factorio-headless'},softwareRecovery:recoveryState?{required:true,backup:'before-software-update.zip'}:null,image:'ghcr.io/jkenneydaniel/factorio-server:runtime-fc.1'}});});
  await page.route('**/api/application-releases',route=>route.fulfill({json:{game:'factorio',software:{mode:'runtime'},stable:'2.1.23',experimental:'2.1.24',choices:['2.1.24','2.1.23','2.0.78','2.0.77'].map(version=>({kind:'software',version,channel:version==='2.1.23'?'stable':version==='2.1.24'?'experimental':'archived',notesUrl:'https://wiki.factorio.com/Version_history/2.0.0#'+version}))}}));
  const submissions=[];await page.route('**/api/jobs',async route=>{if(route.request().method()!=='POST')return route.continue();submissions.push(route.request().postDataJSON());recoveryState=!recovery;await route.fulfill({status:202,json:{id:'synthetic-runtime-job',state:'queued'}});});
  await factorio(page,'#settings/updates');
  await expect(page.getByRole('heading',{name:'Factorio software',exact:true})).toBeVisible();
  if(recovery){
    await expect(page.getByRole('combobox',{name:'Factorio version',exact:true})).toBeHidden();
    await page.getByRole('button',{name:'Recover software update',exact:true}).click();
    await expect(page.getByRole('dialog')).toContainText('pre-update world, settings, mods and previous Factorio release');
    await page.getByRole('dialog').getByRole('button',{name:'Restore previous release',exact:true}).click();
  }else{
    const picker=page.getByRole('combobox',{name:'Factorio version',exact:true});
    await expect(picker).toHaveAttribute('aria-autocomplete','list');
    await expect(picker).toHaveValue('2.0.77');
    await expect(page.getByRole('button',{name:'Review software update',exact:true})).toBeDisabled();
    await picker.fill('9.9.9');
    await expect(page.getByRole('option')).toHaveCount(0);
    await expect(page.getByText(/No versions match/)).toBeVisible();
    await expect(page.getByRole('button',{name:'Review software update',exact:true})).toBeDisabled();
    await picker.fill('stable');
    await expect(page.getByRole('option')).toHaveText(['2.1.23 · stable']);
    await picker.fill('2.0.78');
    await picker.press('ArrowDown');await picker.press('Enter');
    await expect(picker).toHaveValue('2.0.78');
    await page.getByRole('button',{name:'Review software update',exact:true}).click();
    await expect(page.getByRole('dialog')).toContainText('2.0.78');
    await expect(page.getByRole('dialog')).toContainText('backup');
    await page.getByRole('dialog').getByRole('button',{name:'Install software',exact:true}).click();
  }
  await expect.poll(()=>submissions.length).toBe(1);
  expect(submissions[0]).toMatchObject({action:recovery?'software-recover':'software-update',params:{confirm:true,...(recovery?{}:{version:'2.0.78'})}});
  if(recovery)await expect(page.getByRole('combobox',{name:'Factorio version',exact:true})).toBeVisible({timeout:10000});
  else await expect(page.getByRole('button',{name:'Recover software update',exact:true})).toBeVisible({timeout:10000});
  await page.screenshot({path:testInfo.outputPath('factorio-runtime.png'),fullPage:true});
});
test('Factorio preview dialogs belong to their capability activation and close after rendering', async ({
  page,
}) => {
  await page.route('**/api/worlds', async (route) => {
    const response = await route.fetch(),
      value = await response.json();
    value.worlds[0].hasPreview = true;
    await route.fulfill({json: value});
  });
  await page.route('**/api/preview?*', (route) =>
    route.fulfill({
      contentType: 'image/png',
      body: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aFOsAAAAASUVORK5CYII=',
        'base64',
      ),
    }),
  );
  await factorio(page, '#worlds');
  await page
    .getByRole('button', {name: 'Preview', exact: true})
    .first()
    .click();
  await expect(page.locator('#preview-dialog')).toBeVisible();
  await page.getByRole('button', {name: /Close preview/}).click();
  await expect(page.locator('#preview-dialog')).toBeHidden();
  await followPanelLink(page, 'Map');
  await expect(page.locator('#preview-dialog')).toHaveCount(0);
  await followPanelLink(page, 'Worlds');
  await expect(page.locator('#preview-dialog')).toHaveCount(1);
});
test('Factorio retries an unavailable capability template without replacing its session or duplicating controls', async ({
  page,
}) => {
  let fail = true;
  await page.route('**/factorio/worlds.html', (route) =>
    fail ? route.fulfill({status: 503, body: 'Unavailable'}) : route.continue(),
  );
  await factorio(page, '#worlds');
  await expect(
    page.getByRole('heading', {
      name: 'This screen could not be loaded.',
      exact: true,
    }),
  ).toBeVisible();
  await openFleetMenu(page);
  await expect(nav(page)).toBeVisible();
  await closeFleetMenu(page);
  fail = false;
  await page.getByRole('button', {name: 'Try again', exact: true}).click();
  await expect(page.locator('#world-search')).toBeVisible();
  await expect(page.locator('#preview-dialog')).toHaveCount(1);
  await expect(page).toHaveURL(origins.factorio + scope + '/#worlds');
});
test('Factorio renders markup-shaped world names as text in its capability template', async ({
  page,
}) => {
  const name = '<img data-untrusted-name src=x onerror=alert(1)>.zip';
  await page.route('**/api/worlds', async (route) => {
    const response = await route.fetch(),
      value = await response.json();
    value.worlds[0].name = name;
    await route.fulfill({json: value});
  });
  await factorio(page, '#worlds');
  await expect(page.locator('#world-results')).toContainText(
    '<img data untrusted name src=x onerror=alert(1)>',
  );
  await expect(page.locator('img[data-untrusted-name]')).toHaveCount(0);
});
test('Factorio discards a saved draft and mounts a working fresh editor from its template', async ({
  page,
}, testInfo) => {
  // This journey mutates its own disposable account store, including real
  // revision validation, so leaving at step 2 cannot affect another browser.
  let setups = emptySetups();
  await page.route('**/api/world-setups', async (route) => {
    try {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON();
        if (body.operation === 'draft')
          await new Promise((resolve) => setTimeout(resolve, 40));
        setups = changeSetups(setups, body);
      }
      await route.fulfill({json: setups});
    } catch (error) {
      await route.fulfill({
        status: error.status || 400,
        json: {error: error.message},
      });
    }
  });
  await factorio(page, '#worlds/create');
  await page
    .getByRole('textbox', {name: /^World name/})
    .fill('Discard this draft');
  await expect(page.locator('#draft-save-state')).toContainText(
    'Draft saved to your account',
  );
  await page.getByText('Saved presets & draft options', {exact: true}).click();
  await page.getByRole('button', {name: 'Start fresh', exact: true}).click();
  await page
    .getByRole('dialog', {name: 'Start a fresh draft?'})
    .getByRole('button', {name: 'Continue', exact: true})
    .click();
  await expect(page.getByRole('textbox', {name: /^World name/})).toHaveValue(
    '',
  );
  await page
    .getByRole('textbox', {name: /^World name/})
    .fill('Fresh editor draft');
  await page
    .getByRole('button', {name: 'Customize world', exact: true})
    .click();
  await expect(
    page.getByRole('tab', {name: 'Resources', exact: true}),
  ).toBeVisible();
  await expect(page.locator('#draft-save-state')).toContainText(
    'Draft saved to your account',
  );
  await page.evaluate(() => {
    globalThis.document.activeElement?.blur();
    globalThis.window.scrollTo({top: 0, behavior: 'instant'});
  });
  await page.screenshot({
    path: testInfo.outputPath('world-editor.png'),
    fullPage: true,
  });
});
test('Factorio keeps an unsaved world draft and its route when storage fails, then permits navigation after retry', async ({
  page,
}) => {
  const blocked = (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({
          status: 503,
          json: {error: 'Draft storage unavailable.'},
        })
      : route.continue();
  await page.route('**/api/world-setups', blocked);
  await factorio(page, '#worlds/create');
  await page
    .getByRole('textbox', {name: /^World name/})
    .fill('Protected draft');
  await expect(page.locator('#draft-save-state')).toContainText(
    'Draft storage unavailable',
  );
  await followPanelLink(page, 'Overview');
  await expect(page).toHaveURL(new RegExp(scope + '/#worlds/create$'));
  await expect(page.getByRole('textbox', {name: /^World name/})).toHaveValue(
    'Protected draft',
  );
  await page.unroute('**/api/world-setups', blocked);
  await page
    .getByRole('textbox', {name: /^World name/})
    .fill('Protected draft retry');
  await expect(page.locator('#draft-save-state')).toContainText(
    'Draft saved to your account',
  );
  await followPanelLink(page, 'Overview');
  await expect(page).toHaveURL(new RegExp(scope + '/#overview$'));
});
test('Factorio shared action forms submit only their declared parameters inside the server scope', async ({
  page,
}) => {
  let job = null;
  const submissions = [];
  await page.route(/\/api\/jobs(?:\?.*)?$/, (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      submissions.push(body);
      expect(route.request().url()).toBe(
        origins.factorio + scope + '/api/jobs',
      );
      job = {
        id: 'shared-form-' + submissions.length,
        action: body.action,
        state: 'succeeded',
        message: 'Synthetic command completed.',
        result: 'Synthetic command output',
        started: new Date().toISOString(),
        actor: 'Preview',
      };
      return route.fulfill({status: 202, json: job});
    }
    return route.fulfill({json: {jobs: job ? [job] : [], active: null}});
  });
  await factorio(page, '#logs');
  await page
    .getByLabel('Administrative command', {exact: true})
    .selectOption('/seed');
  await page.getByRole('button', {name: 'Run command', exact: true}).click();
  await expect(page.locator('#console-output')).toHaveText(
    'Synthetic command output',
  );
  expect(submissions[0].action).toBe('console');
  expect(submissions[0].params).toEqual({command: '/seed'});
});
test('Factorio shared registration confirms passwords before submitting an invitation', async ({
  page,
}) => {
  let registrations = 0;
  await page.route('**/api/register', (route) => {
    registrations++;
    return route.fulfill({
      status: 400,
      json: {error: 'No registration expected.'},
    });
  });
  await page.goto(origins.factorio + scope + '/#register=' + 'a'.repeat(43));
  await page.getByLabel('Username', {exact: true}).fill('InvitedUser');
  await page
    .getByLabel('Password', {exact: true})
    .fill('registration-preview-password');
  await page
    .getByLabel('Confirm password', {exact: true})
    .fill('different-preview-password');
  await page.getByRole('button', {name: 'Create account', exact: true}).click();
  await expect(page.locator('#auth-error')).toContainText('do not match');
  expect(registrations).toBe(0);
});
test('shared configuration retains a draft across navigation and a rejected stale save until explicit reload', async ({
  page,
}, testInfo) => {
  const externalName = 'Changed elsewhere ' + testInfo.project.name;
  await page.goto(origins.application);
  await page.getByLabel('Username', {exact: true}).fill('Owner');
  await page
    .getByLabel('Password', {exact: true})
    .fill('application-preview-password');
  await page.getByRole('button', {name: 'Sign in', exact: true}).click();
  await followPanelLink(page, 'Configuration');
  await page
    .getByLabel('Application name', {exact: true})
    .fill('Unsaved draft');
  await followPanelLink(page, 'Services');
  await followPanelLink(page, 'Configuration');
  await expect(page.getByLabel('Application name', {exact: true})).toHaveValue(
    'Unsaved draft',
  );
  const session = await (
      await page.request.get(origins.application + '/api/session')
    ).json(),
    configuration = await (
      await page.request.get(origins.application + '/api/settings')
    ).json();
  const accepted = await page.request.post(origins.application + '/api/jobs', {
    headers: {origin: origins.application, 'x-csrf-token': session.csrf},
    data: {
      action: 'save-settings',
      params: {
        values: {...configuration.values, applicationName: externalName},
        revision: configuration.revision,
      },
    },
  });
  expect(accepted.status()).toBe(202);
  const job = await accepted.json();
  await expect
    .poll(async () => {
      const snapshot = await (
        await page.request.get(origins.application + '/api/jobs')
      ).json();
      return (
        !snapshot.active &&
        snapshot.jobs.find((item) => item.id === job.id)?.state
      );
    })
    .toBe('succeeded');
  await followPanelLink(page, 'Services');
  await followPanelLink(page, 'Configuration');
  await expect(page.locator('#settings-note')).toContainText(
    'draft is retained',
  );
  await page
    .getByRole('button', {name: 'Save configuration', exact: true})
    .click();
  await expect(page.locator('.product-feedback')).toContainText(
    'Configuration changed',
  );
  await expect(page.getByLabel('Application name', {exact: true})).toHaveValue(
    'Unsaved draft',
  );
  await page
    .getByRole('button', {name: 'Reload saved configuration', exact: true})
    .click();
  await expect(page.getByRole('dialog')).toContainText(
    'discard this local draft',
  );
  await page
    .getByRole('dialog')
    .getByRole('button', {name: 'Continue', exact: true})
    .click();
  await expect(page.getByLabel('Application name', {exact: true})).toHaveValue(
    externalName,
  );
});
test('first administrator registration validates confirmation and requires an explicit welcome completion', async ({
  page,
}) => {
  const login = await page.request.post(origins.fleet + '/api/login', {
    headers: {origin: origins.fleet},
    data: {username: 'Preview', password: 'isolated-panel-preview-password'},
  });
  expect(login.ok()).toBe(true);
  const user = await login.json();
  let registrations = 0,
    completed = 0,
    serverWrites = 0;
  await page.route('**/api/registration', (route) =>
    route.fulfill({json: {owner: true, role: 'admin'}}),
  );
  await page.route('**/api/register', (route) => {
    registrations++;
    return route.fulfill({json: {...user, onboarding: {completed: false}}});
  });
  await page.route('**/api/onboarding', (route) => {
    completed++;
    return route.fulfill({json: {completed: true}});
  });
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/api/servers'))
      serverWrites++;
  });
  await page.goto(origins.fleet + '/#register=' + 'a'.repeat(43));
  await page.getByLabel('Choose a username', {exact: true}).fill('NewOwner');
  await page
    .getByLabel('Choose a password', {exact: true})
    .fill('registration-preview-password');
  await page
    .getByLabel('Confirm your password', {exact: true})
    .fill('wrong-preview-password');
  await page
    .getByRole('button', {name: 'Create administrator account', exact: true})
    .click();
  await expect(page.locator('#error')).toContainText('do not match');
  expect(registrations).toBe(0);
  await page
    .getByLabel('Confirm your password', {exact: true})
    .fill('registration-preview-password');
  await page
    .getByRole('button', {name: 'Create administrator account', exact: true})
    .click();
  await expect(page.locator('#onboarding')).toBeVisible();
  await expect(page.locator('#dashboard')).toBeHidden();
  expect(registrations).toBe(1);
  expect(completed).toBe(0);
  await page.getByRole('button', {name: 'Open my panel', exact: true}).click();
  await expect(page.locator('#onboarding')).toBeHidden();
  await expect(page.locator('#dashboard')).toBeVisible();
  expect(completed).toBe(1);
  expect(serverWrites).toBe(0);
});
test('a declaration-only deployment screen owns refresh, confirmation and delegated actions without duplicate submissions', async ({
  page,
}) => {
  const submissions = [];
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      new URL(request.url()).pathname === '/api/jobs'
    )
      submissions.push(request.postDataJSON());
  });
  await page.goto(origins.application);
  await page.getByLabel('Username', {exact: true}).fill('Deployer');
  await page
    .getByLabel('Password', {exact: true})
    .fill('application-preview-password');
  await page.getByRole('button', {name: 'Sign in', exact: true}).click();
  await followPanelLink(page, 'Deployment');
  await expect(
    page.getByRole('heading', {name: 'Application deployment', exact: true}),
  ).toBeVisible();
  const deploy = page.getByRole('button', {
    name: 'Deploy application',
    exact: true,
  });
  await expect(deploy).toHaveCount(1);
  await expect(deploy).toBeEnabled();
  await expect(
    page.getByRole('cell', {name: 'complete', exact: true}),
  ).toHaveCount(3);
  for (let index = 0; index < 2; index++)
    await page
      .getByRole('button', {name: 'Refresh deployment', exact: true})
      .click();
  await deploy.click();
  await expect(page.getByRole('dialog')).toContainText('database migration');
  await page
    .getByRole('dialog')
    .getByRole('button', {name: 'Cancel', exact: true})
    .click();
  expect(submissions).toEqual([]);
  await followPanelLink(page, 'Services');
  await followPanelLink(page, 'Deployment');
  await expect(deploy).toHaveCount(1);
  await deploy.click();
  await page
    .getByRole('dialog')
    .getByRole('button', {name: 'Continue', exact: true})
    .click();
  await expect(page.locator('.product-feedback')).toContainText(
    'Application deployment verified',
  );
  expect(submissions).toHaveLength(1);
  expect(submissions[0]).toMatchObject({
    action: 'deploy',
    params: {confirm: true},
  });
  await followPanelLink(page, 'Overview');
  await expect(
    page.getByRole('button', {name: 'Start', exact: true}),
  ).toHaveCount(0);
  const metadata = await (
    await page.request.get(origins.application + '/application-definition.json')
  ).json();
  expect(JSON.stringify(metadata)).not.toMatch(
    /fixture-private-application-key|secretRefs|fixture-key/,
  );
  expect(await page.locator('body').innerText()).not.toContain(
    'fixture-private-application-key',
  );
});
test('a non-game definition shares configuration, services, logs, accounts and operation workflows without application browser code', async ({
  page,
}, testInfo) => {
  const assets = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'script')
      assets.push(new URL(request.url()).pathname);
  });
  await page.goto(origins.application);
  await page.getByLabel('Username', {exact: true}).fill('Owner');
  await page
    .getByLabel('Password', {exact: true})
    .fill('application-preview-password');
  await page.getByRole('button', {name: 'Sign in', exact: true}).click();
  await openFleetMenu(page);
  await expect(
    nav(page).getByRole('link', {name: 'Services', exact: true}),
  ).toBeVisible();
  await expect(
    nav(page).getByRole('link', {name: /Players|Worlds|Map/}),
  ).toHaveCount(0);
  await followPanelLink(page, 'Configuration');
  await page
    .getByLabel('Application name', {exact: true})
    .fill('Browser application');
  await page.getByLabel('Queue concurrency', {exact: true}).fill('3');
  await page
    .getByRole('button', {name: 'Save configuration', exact: true})
    .click();
  // A settled job can remain active through its final cleanup write. Completion
  // feedback then arrives on the next five-second poll, after the POST returns.
  await expect(page.locator('.product-feedback')).toContainText(
    'Configuration saved',
    {timeout: 10000},
  );
  await page.reload();
  await expect(page.getByLabel('Application name', {exact: true})).toHaveValue(
    'Browser application',
  );
  await followPanelLink(page, 'Overview');
  await page.getByRole('button', {name: 'Start', exact: true}).click();
  await expect(page.locator('#connection-state')).toHaveText('Ready');
  await page.screenshot({
    path: testInfo.outputPath('shared-application.png'),
    fullPage: true,
  });
  await followPanelLink(page, 'Services');
  await expect(page.getByRole('cell', {name: 'web', exact: true})).toHaveCount(
    2,
  );
  await expect(
    page.getByRole('cell', {name: 'worker', exact: true}),
  ).toBeVisible();
  await expect(
    page.getByRole('cell', {name: 'scheduler', exact: true}),
  ).toHaveCount(2);
  await followPanelLink(page, 'Configuration');
  await expect(
    page.getByLabel('Application name', {exact: true}),
  ).toBeDisabled();
  await followPanelLink(page, 'Logs');
  await expect(page.locator('#logs')).toContainText(
    'Browser application / concurrency 3',
  );
  await followPanelLink(page, 'Overview');
  await page.getByRole('button', {name: 'Stop', exact: true}).click();
  await expect(page.getByRole('dialog')).toContainText(
    'queue workers and scheduler',
  );
  await page
    .getByRole('dialog')
    .getByRole('button', {name: 'Continue', exact: true})
    .click();
  await expect(page.locator('#connection-state')).toHaveText('Stopped');
  await followPanelLink(page, 'Accounts');
  await mySignIn(page);
  await expect(
    page.getByRole('heading', {name: 'Signed-in sessions', exact: true}),
  ).toBeVisible();
  expect(
    assets.some((path) => /\/(rust|factorio|web-stack)\//.test(path)),
  ).toBe(false);
});
test('the shared application host filters delegated tools and the backend enforces the same permissions', async ({
  page,
}) => {
  await page.goto(origins.application);
  await page.getByLabel('Username', {exact: true}).fill('Read');
  await page
    .getByLabel('Password', {exact: true})
    .fill('application-preview-password');
  await page.getByRole('button', {name: 'Sign in', exact: true}).click();
  await openFleetMenu(page);
  await expect(
    nav(page).getByRole('link', {name: 'Services', exact: true}),
  ).toBeVisible();
  await expect(
    nav(page).getByRole('link', {name: 'Configuration', exact: true}),
  ).toBeHidden();
  await expect(
    page.getByRole('button', {name: 'Start', exact: true}),
  ).toHaveCount(0);
  await page.goto(origins.application + '/#settings');
  await expect(
    page.getByRole('heading', {name: 'Overview', exact: true}),
  ).toBeVisible();
  expect(
    (await page.request.get(origins.application + '/api/settings')).status(),
  ).toBe(403);
});
for (const field of ['Player limit', 'Autosave interval (seconds)']) {
  test('Rust requires ' + field + ' before submitting settings', async ({page}, info) => {
    const jobs = [], submissions = [];
    await page.route('**/api/status', async route => {
      const response = await route.fetch();
      await route.fulfill({json: {...await response.json(), running: false, activeJob: null}});
    });
    await page.route('**/api/settings', async route => {
      const response = await route.fetch();
      await route.fulfill({json: {...await response.json(), editable: true}});
    });
    await page.route(/\/api\/jobs(?:\?.*)?$/, async route => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON();
        submissions.push(body);
        const job = {id: 'settings-validation-' + jobs.length, action: body.action, state: 'succeeded', message: 'Synthetic settings accepted', started: new Date().toISOString(), actor: 'admin'};
        jobs.unshift(job);
        return route.fulfill({status: 202, json: job});
      }
      const response = await route.fetch();
      await route.fulfill({json: {...await response.json(), jobs, active: null}});
    });
    await login(page, 'rust');
    await followPanelLink(page, 'Settings');
    const settings = page.locator('#settings');
    const input = settings.getByRole('spinbutton', {name: field, exact: true});
    await expect(input).toBeEnabled();
    await settings.getByRole('spinbutton', {name: 'Player limit', exact: true}).fill('64');
    await settings.getByRole('spinbutton', {name: 'Autosave interval (seconds)', exact: true}).fill('900');
    await input.fill('');
    await settings.getByRole('button', {name: 'Save settings', exact: true}).click();
    expect(await input.evaluate(element => element.validity.valueMissing)).toBe(true);
    expect(submissions).toEqual([]);
    await page.screenshot({path: info.outputPath(field.startsWith('Player') ? 'rust-player-limit-required.png' : 'rust-autosave-required.png'), fullPage: true});
    await input.fill(field.startsWith('Player') ? '64' : '900');
    await settings.getByRole('button', {name: 'Save settings', exact: true}).click();
    await expect.poll(() => submissions.length).toBe(1);
    expect(submissions[0]).toMatchObject({action: 'save-settings', params: {values: {'server.maxplayers': 64, 'server.saveinterval': 900}, revision: expect.any(String)}});
  });
}

test('Rust navigation cancels a delayed players load before another screen renders', async ({
  page,
}) => {
  let release, entered;
  const held = new Promise((resolve) => {
      release = resolve;
    }),
    started = new Promise((resolve) => {
      entered = resolve;
    });
  await page.route('**/api/players', async (route) => {
    entered();
    await held;
    await route
      .fulfill({
        json: {
          available: true,
          players: [
            {name: 'Late old player', id: 'old', ping: 1, connectedSeconds: 60},
          ],
        },
      })
      .catch(() => {});
  });
  await login(page, 'rust');
  await followPanelLink(page, 'Players');
  await started;
  await followPanelLink(page, 'Settings');
  await expect(page.locator('[data-view=settings]')).toBeVisible();
  release();
  await expect(page.locator('#settings input').first()).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Late old player');
});
test('fleet sign-out cancels pending host reads before an assigned account signs in', async ({
  page,
}) => {
  let release, entered;
  const held = new Promise((resolve) => {
      release = resolve;
    }),
    started = new Promise((resolve) => {
      entered = resolve;
    });
  await page.route('**/api/hosts', async (route) => {
    const response = await route.fetch();
    entered();
    await held;
    await route.fulfill({response}).catch(() => {});
  });
  await login(page, 'fleet', 'Preview');
  await started;
  await signOutOfPanel(page);
  await expect(
    page.getByRole('button', {name: 'Sign in', exact: true}),
  ).toBeVisible();
  release();
  await page.getByLabel('Username', {exact: true}).fill('Assigned');
  await page
    .getByLabel('Password', {exact: true})
    .fill('isolated-panel-preview-password');
  await page.getByRole('button', {name: 'Sign in', exact: true}).click();
  await expect(page.locator('#servers')).toContainText('Friday factory');
  await expect(page.locator('#servers')).not.toContainText('Island crew');
  await openFleetMenu(page);
  await expect(
    nav(page).getByRole('link', {name: 'Hosts', exact: true}),
  ).toBeHidden();
});
test('a third game contributes delegated tools through the shared shell and operation lifecycle', async ({
  page,
}) => {
  await page.goto(origins.arena);
  await page.getByLabel('Username', {exact: true}).fill('Assigned');
  await page
    .getByLabel('Password', {exact: true})
    .fill('arena-preview-password');
  await page.getByRole('button', {name: 'Sign in', exact: true}).click();
  await followPanelLink(page, 'Arena');
  const before = Number(await page.locator('#arena-score').textContent());
  await page.getByRole('button', {name: 'Rotate arena', exact: true}).click();
  // Completion can first be observed on the shell's next five-second poll.
  await expect(page.locator('#arena-score')).toHaveText(String(before + 1), {
    timeout: 15_000,
  });
  await openFleetMenu(page);
  await expect(
    nav(page).getByRole('link', {name: 'Arena', exact: true}),
  ).toHaveAttribute('aria-current', 'page');
});
test('a third game cannot expose or authorize its custom action without its explicit grant', async ({
  page,
}) => {
  await page.goto(origins.arena);
  await page.getByLabel('Username', {exact: true}).fill('Read');
  await page
    .getByLabel('Password', {exact: true})
    .fill('arena-preview-password');
  await page.getByRole('button', {name: 'Sign in', exact: true}).click();
  await openFleetMenu(page);
  await expect(
    nav(page).getByRole('link', {name: 'Overview', exact: true}),
  ).toBeVisible();
  await expect(
    nav(page).getByRole('link', {name: 'Arena', exact: true}),
  ).toBeHidden();
  await page.goto(origins.arena + '/#arena');
  await expect(page.locator('#arena-score')).toBeVisible();
  await expect(
    page.getByRole('button', {name: 'Rotate arena', exact: true}),
  ).toHaveCount(0);
  const session = await (
    await page.request.get(origins.arena + '/api/session')
  ).json();
  const denied = await page.request.post(origins.arena + '/api/jobs', {
    headers: {origin: origins.arena, 'x-csrf-token': session.csrf},
    data: {action: 'rotate'},
  });
  expect(denied.status()).toBe(403);
});
async function factorio(page, hash = '#overview', {onboarding = false} = {}) {
  await page.route('**/api/session', async (route) => {
    const response = await route.fetch();
    const user = await response.json();
    await route.fulfill({
      json: {...user, onboarding: {completed: !onboarding}},
    });
  });
  await page.goto(origins.factorio + scope + '/' + hash);
}
test('scoped server menu reveals every permitted destination and preserves the server path', async ({page}, info) => {
  await factorio(page);
  const timestamp = page.locator('.application-metrics > div').filter({hasText: 'Last confirmed save'}).locator('strong');
  await expect(timestamp).toHaveText(/\d/);
  await expect(timestamp).not.toHaveText(/T\d\d:/);
  await expect(page.locator('.product-mark')).toHaveJSProperty('complete', true);
  const menu = page.locator('.fleet-menu-toggle');
  if (info.project.name === 'mobile') {
    await menu.click();
    await expect(menu).toHaveAttribute('aria-expanded', 'true');
    await expect(nav(page).getByRole('link', {name:'Operations', exact:true})).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(menu).toBeFocused();
    await menu.click();
  } else await expect(menu).toBeHidden();
  await followPanelLink(page, 'Operations');
  await expect(page).toHaveURL(origins.factorio + scope + '/#operations');
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await openFleetMenu(page);
  await expect(nav(page).getByRole('link', {name:'Operations', exact:true})).toBeInViewport();
});

async function login(page, game, username = 'admin') {
  await page.goto(origins[game]);
  await page.getByLabel('Username', {exact: true}).fill(username);
  await page
    .getByLabel('Password', {exact: true})
    .fill(
      game === 'fleet'
        ? 'isolated-panel-preview-password'
        : 'rust-preview-password',
    );
  await page.getByRole('button', {name: 'Sign in', exact: true}).click();
  await expect(page.locator('.product-shell')).toBeVisible();
}

for (const game of ['factorio', 'rust']) {
  test(game + ' Overview actions track controller status before load and after disconnection', async ({page}, info) => {
    let releaseStatus;
    const firstStatus = new Promise(resolve => {releaseStatus = resolve;});
    let initial = true, offline = false, running = true;
    const submissions = [];
    await page.route('**/api/status', async route => {
      if (initial) await firstStatus;
      if (offline) return route.fulfill({status: 503, json: {error: 'Synthetic controller unavailable.'}});
      const response = await route.fetch();
      await route.fulfill({json: {...await response.json(), running, ready: running, activeJob: null, managementBusy: false, imageMigration: null}});
    });
    await page.route(/\/api\/jobs(?:\?.*)?$/, route => {
      if (route.request().method() !== 'POST') return route.fallback();
      submissions.push(route.request().postDataJSON());
      return route.fulfill({status: 409, json: {error: 'No operation expected.'}});
    });
    const opening = game === 'factorio' ? factorio(page) : login(page, 'rust');
    const overview = page.locator('[data-view=overview]');
    const actions = overview.locator('button[data-action]');
    try {
      await expect(overview).toBeVisible();
      await expect(actions).toHaveCount(game === 'factorio' ? 4 : 3);
      for (const button of await actions.all()) await expect(button).toBeDisabled();
    } finally {
      initial = false;
      releaseStatus();
      await opening;
    }
    await expect(overview.locator('[data-action=stop]')).toBeEnabled();
    await expect(overview.locator('[data-action=restart]')).toBeEnabled();
    await expect(overview.locator('[data-action=start]')).toBeDisabled();
    offline = true;
    await expect(page.locator('#connection-state')).toHaveText('Controller unavailable', {timeout: 10000});
    for (const button of await actions.all()) await expect(button).toBeDisabled();
    await page.screenshot({path: info.outputPath(game + '-overview-unavailable.png'), fullPage: true});
    running = false;
    offline = false;
    await expect(overview.locator('[data-action=start]')).toBeEnabled({timeout: 10000});
    await expect(overview.locator('[data-action=stop]')).toBeDisabled();
    await expect(overview.locator('[data-action=restart]')).toBeDisabled();
    if (game === 'factorio') await expect(overview.locator('[data-action=save]')).toBeDisabled();
    expect(submissions).toEqual([]);
  });
}

test('scoped world creation keeps the server pathname through completion and reload', async ({
  page,
}) => {
  await factorio(page, '#worlds/create');
  await page
    .getByRole('textbox', {name: /^World name/})
    .fill('Browser regression world');
  await page.getByRole('button', {name: 'Customize world'}).click();
  await page.getByRole('button', {name: 'Review world'}).click();
  await page.getByRole('button', {name: /Create world/}).click();
  await expect(page).toHaveURL(origins.factorio + scope + '/#worlds/created');
  await page.reload();
  await openFleetMenu(page);
  await expect(
    nav(page).getByRole('link', {name: 'Worlds', exact: true}),
  ).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('main')).toContainText('Browser regression world');
  await expect(
    page.getByRole('link', {name: 'All servers', exact: true}),
  ).toHaveAttribute('href', '/');
});

test('Factorio setup can be deferred without hiding server navigation', async ({
  page,
}) => {
  await factorio(page, '#setup', {onboarding: true});
  await openFleetMenu(page);
  await expect(nav(page)).toBeHidden();
  await closeFleetMenu(page);
  await page.getByRole('link', {name: 'Do this later', exact: true}).click();
  await openFleetMenu(page);
  await expect(nav(page)).toBeVisible();
  await followPanelLink(page, 'Worlds');
  await expect(page).toHaveURL(origins.factorio + scope + '/#worlds');
});

test('completing Factorio setup reveals navigation immediately', async ({
  page,
}) => {
  await factorio(page, '#setup', {onboarding: true});
  await page.locator('#finish-setup').click();
  await openFleetMenu(page);
  await expect(nav(page)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(scope + '/#overview$'));
});

test('a delayed session never flashes the sign-in form', async ({page}) => {
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  await page.route('**/api/session', async (route) => {
    await held;
    await route.fulfill({
      json: {
        username: 'Preview',
        role: 'admin',
        csrf: 'fixture',
        onboarding: {completed: true},
      },
    });
  });
  await page.goto(origins.factorio + scope + '/');
  await expect(page.locator('#session-loading')).toBeVisible();
  await expect(page.locator('#auth')).toBeHidden();
  release();
  await openFleetMenu(page);
  await expect(nav(page)).toBeVisible();
});

test('Factorio recovery review restores the scoped page controls immediately', async ({
  page,
}) => {
  let reviewed = false,
    checked = false;
  const job = {
    id: 'factorio-interrupted',
    action: 'restart',
    state: 'interrupted',
    message: 'Review the interrupted restart.',
    started: new Date().toISOString(),
  };
  const record = () => ({
    ...job,
    recovery: {
      required: !reviewed,
      retryable: false,
      ...(checked && {
        checkedAt: new Date().toISOString(),
        message:
          'Review the current server and logs. No operation was replayed.',
      }),
    },
  });
  await page.route(/\/api\/jobs(?:\?.*)?$/, (route) =>
    route.fulfill({
      json: {jobs: [record()], active: null, recoveryRequired: !reviewed},
    }),
  );
  await page.route('**/api/jobs/recovery', (route) => {
    const body = route.request().postDataJSON();
    if (body.operation === 'inspect') checked = true;
    if (body.operation === 'acknowledge' && checked && body.confirm)
      reviewed = true;
    return route.fulfill({json: record()});
  });
  await factorio(page);
  const recovery = page.getByRole('region', {name: 'Operation recovery'}),
    save = page.getByRole('button', {name: 'Save now', exact: true});
  await expect(save).toBeDisabled();
  await recovery
    .getByRole('button', {name: 'Check outcome', exact: true})
    .click();
  await recovery
    .getByRole('button', {name: 'I’ve reviewed this operation', exact: true})
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', {name: 'Continue', exact: true})
    .click();
  await expect(recovery).toBeHidden();
  await expect(save).toBeEnabled();
  await expect(page).toHaveURL(origins.factorio + scope + '/#overview');
});

test('Rust confirms interruption and cancellation sends no operation', async ({
  page,
}) => {
  await login(page, 'rust');
  await openFleetMenu(page);
  await expect(nav(page)).toBeVisible();
  await closeFleetMenu(page);
  await expect(page.locator('#server-name')).toHaveText('North Coast · Rust');
  const writes = [];
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().endsWith('/api/jobs'))
      writes.push(req.url());
  });
  await page.getByRole('button', {name: 'Restart', exact: true}).click();
  await expect(page.getByRole('dialog')).toContainText('Connected players');
  await page.getByRole('button', {name: 'Cancel', exact: true}).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  expect(writes).toEqual([]);
});

test('fleet creation fields follow the selected game policy', async ({
  page,
}) => {
  await login(page, 'fleet', 'Preview');
  await page.getByRole('button', {name: 'Create server', exact: true}).click();
  const form = page.locator('#create');
  await expect(page.locator('#create-submit')).toBeEnabled();
  await expect(form.locator('[name=memoryGiB]')).toHaveValue('2');
  await expect(form.locator('[name=softwareMode]')).toHaveValue('image');
  await form.locator('[name=softwareMode]').selectOption('runtime');
  await expect(form.locator('[name=softwareMode]')).toHaveValue('runtime');
  await form.locator('[name=game]').selectOption('rust');
  await expect(form.locator('[name=memoryGiB]')).toHaveValue('12');
  await expect(form.locator('[name=softwareMode]')).toBeEnabled();
  await expect(form.locator('[name=softwareMode]')).toHaveValue('runtime');
  await form.locator('[name=softwareMode]').selectOption('managed');
  await expect(form.locator('[name=worldSize]')).toHaveValue('2000');
  await expect(form.locator('[name=worldSize]')).toHaveAttribute(
    'type',
    'range',
  );
  await page.locator('#close-create').click();
});

test('fleet creation submits a named provider choice while keeping the legacy default', async ({page}) => {
  await page.route(/\/api\/(?:hosts\/[^/]+\/)?catalog$/, async route => {
    const response = await route.fetch(), data = await response.json();
    data.games = data.games.map(game => game.id === 'rust' ? {...game, softwareModes: ['runtime', 'managed'], defaultSoftwareMode: 'runtime', runtimeKey: 'managed', runtimeLabel: 'Prepare verified software', runtimeImage: 'ghcr.io/jkenneydaniel/rust-server:managed-lg.1'} : game);
    await route.fulfill({json: data});
  });
  const submitted = [];
  await page.route(/\/api\/(?:hosts\/[^/]+\/)?servers$/, async route => {
    if (route.request().method() !== 'POST') return route.continue();
    submitted.push(route.request().postDataJSON());
    await route.fulfill({status: 202, json: {id: 'new-fixture', state: 'queued'}});
  });
  await login(page, 'fleet', 'Preview');
  await page.getByRole('button', {name: 'Create server', exact: true}).click();
  const form = page.locator('#create');
  await expect(page.locator('#create-submit')).toBeEnabled();
  await form.locator('[name=game]').selectOption('rust');
  await expect(form.locator('[name=softwareMode]')).toHaveValue('runtime');
  await expect(form.locator('[name=softwareMode]')).toBeVisible();
  await form.locator('[name=softwareMode]').selectOption({label: 'Prepare verified software'});
  await form.locator('[name=name]').fill('New isolated fixture');
  await page.locator('#create-submit').click();
  await expect.poll(() => submitted.length).toBe(1);
  expect(submitted[0]).toMatchObject({game: 'rust', softwareMode: 'managed', name: 'New isolated fixture'});
});

test('fleet viewers cannot access administrative controls or write endpoints', async ({
  page,
}) => {
  await login(page, 'fleet', 'Viewer');
  await expect(
    page.getByRole('button', {name: 'Create server', exact: true}),
  ).toBeHidden();
  await openFleetMenu(page);
  await expect(
    nav(page).getByRole('link', {name: 'Accounts', exact: true}),
  ).toBeHidden();
  await closeFleetMenu(page);
  await expect(page.locator('[data-publish],[data-remove]')).toHaveCount(0);
  const session = await (
    await page.request.get(origins.fleet + '/api/session')
  ).json();
  const response = await page.request.post(origins.fleet + '/api/servers', {
    headers: {'x-csrf-token': session.csrf, origin: origins.fleet},
    data: {game: 'factorio', name: 'Denied'},
  });
  expect(response.status()).toBe(403);
});

test('expired fleet sessions clear the shell and return to sign-in', async ({
  page,
}) => {
  await login(page, 'fleet', 'Preview');
  // A real logout invalidates the persisted fixture session. The next UI request
  // receives 401 just as it would after session expiry/revocation.
  const session = await (
    await page.request.get(origins.fleet + '/api/session')
  ).json();
  const logout = await page.request.post(origins.fleet + '/api/logout', {
    headers: {'x-csrf-token': session.csrf, origin: origins.fleet},
    data: {},
  });
  expect(logout.ok()).toBe(true);
  await followPanelLink(page, 'Host settings');
  await expect(page.locator('.product-shell')).toBeHidden();
  await expect(
    page.getByRole('button', {name: 'Sign in', exact: true}),
  ).toBeVisible();
  await expect(page.locator('#login [name=password]')).toHaveValue('');
});

for (const remote of [false, true])
  test(`expired ${remote ? 'remote' : 'local'} server sessions can sign in and resume with server permissions`, async ({
    page,
  }) => {
    const username = remote ? 'Preview' : 'Assigned';
    await login(page, 'fleet', username);
    const previous = await (
      await page.request.get(origins.fleet + '/api/session')
    ).json();
    if (remote) {
      const host = await page.request.post(origins.fleet + '/api/hosts', {
        headers: {'x-csrf-token': previous.csrf, origin: origins.fleet},
        data: {},
      });
      expect(host.ok()).toBe(true);
    }
    const prefix = remote
      ? '/hosts/' + 'd'.repeat(32) + '/servers/' + 'e'.repeat(32)
      : '/servers/' + 'b'.repeat(32);
    await page.goto(origins.fleet + prefix + '/#overview');
    await expect(
      page.getByRole('button', {name: 'Save now', exact: true}),
    ).toBeEnabled();
    const writes = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().includes('/api/jobs'))
        writes.push(request.url());
    });
    const expired = await page.request.post(origins.fleet + '/api/logout', {
      headers: {'x-csrf-token': previous.csrf, origin: origins.fleet},
      data: {},
    });
    expect(expired.ok()).toBe(true);
    await followPanelLink(page, 'Accounts');
    await expect(page.locator('#shell')).toBeHidden();
    await expect(page.locator('#auth')).toBeVisible();
    await page.getByLabel('Username', {exact: true}).fill(username);
    await page.getByLabel('Password', {exact: true}).fill('wrong-password');
    const rejected = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        response.url().endsWith('/api/login'),
    );
    await page.getByRole('button', {name: 'Sign in', exact: true}).click();
    const failure = await rejected;
    expect(failure.url()).toBe(origins.fleet + '/api/login');
    expect(failure.status()).toBe(401);
    await expect(page.locator('#auth-error')).toContainText(
      'password is incorrect',
    );
    await page
      .getByLabel('Password', {exact: true})
      .fill('isolated-panel-preview-password');
    await page.getByRole('button', {name: 'Sign in', exact: true}).click();
    await expect(page.locator('#shell')).toBeVisible();
    await expect(page).toHaveURL(origins.fleet + prefix + '/#accounts');
    if (remote) await mySignIn(page);
    await expect(
      page.getByRole('heading', {name: 'Signed-in sessions', exact: true}),
    ).toBeVisible();
    const renewed = await (
      await page.request.get(origins.fleet + prefix + '/api/session')
    ).json();
    expect(renewed.csrf).not.toBe(previous.csrf);
    expect(renewed.username).toBe(username);
    if (!remote) {
      expect([...renewed.permissions].sort()).toEqual([
        'server.operate',
        'server.view',
      ]);
      await openFleetMenu(page);
      await expect(
        nav(page).getByRole('link', {name: 'Mods', exact: true}),
      ).toBeHidden();
    }
    await followPanelLink(page, 'Overview');
    await expect(
      page.getByRole('button', {name: 'Save now', exact: true}),
    ).toBeEnabled();
    expect(writes).toEqual([]);
  });

test('signing in as an account without the current server returns to its server list', async ({
  page,
}) => {
  await login(page, 'fleet', 'Preview');
  const previous = await (
    await page.request.get(origins.fleet + '/api/session')
  ).json();
  await page.goto(origins.fleet + '/servers/' + 'c'.repeat(32) + '/#overview');
  await expect(page.locator('#shell')).toBeVisible();
  await page.request.post(origins.fleet + '/api/logout', {
    headers: {'x-csrf-token': previous.csrf, origin: origins.fleet},
    data: {},
  });
  await followPanelLink(page, 'Accounts');
  await expect(page.locator('#auth')).toBeVisible();
  await page.getByLabel('Username', {exact: true}).fill('Assigned');
  await page
    .getByLabel('Password', {exact: true})
    .fill('isolated-panel-preview-password');
  await page.getByRole('button', {name: 'Sign in', exact: true}).click();
  await expect(page).toHaveURL(new RegExp('^' + origins.fleet.replaceAll('.', '\\.') + '/(?:#servers)?$'));
  await expect(page.locator('#servers')).toContainText('Friday factory');
  await expect(page.locator('#servers')).not.toContainText('Island crew');
});

test('interrupted operations can be inspected and acknowledged without replaying them', async ({
  page,
}, testInfo) => {
  const writes = [];
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().endsWith('/api/jobs'))
      writes.push(req.url());
  });
  await login(page, 'recovery');
  const recovery = page.getByRole('region', {name: 'Operation recovery'});
  await expect(recovery).toContainText('Review interrupted operations');
  await expect(
    page.getByRole('button', {name: 'Restart', exact: true}),
  ).toBeDisabled();
  await expect(
    recovery.getByRole('button', {name: 'Retry operation', exact: true}),
  ).toHaveCount(0);
  await recovery
    .getByRole('button', {name: 'Check outcome', exact: true})
    .click();
  await expect(recovery).toContainText('No operation was replayed');
  await page.screenshot({
    path: testInfo.outputPath('operation-recovery.png'),
    fullPage: true,
  });
  await recovery
    .getByRole('button', {name: 'I’ve reviewed this operation', exact: true})
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', {name: 'Continue', exact: true})
    .click();
  await expect(recovery).toBeHidden();
  await expect(
    page.getByRole('button', {name: 'Restart', exact: true}),
  ).toBeEnabled();
  await page.reload();
  await expect(page.locator('#server-name')).toHaveText('North Coast · Rust');
  await expect(recovery).toBeHidden();
  expect(writes).toEqual([]);
});

for (const game of ['factorio', 'rust', 'fleet']) {
  test(
    game + ' uses the shared account and invitation workflow',
    async ({page}, testInfo) => {
      if (game === 'factorio') {
        await page.route('**/api/invitations', (route) =>
          route.fulfill({json: {token: 'synthetic-invitation'}}),
        );
        await factorio(page, '#accounts');
      } else {
        await login(page, game, game === 'fleet' ? 'Preview' : 'admin');
        await followPanelLink(page, 'Accounts');
      }
      await expect(
        page.getByRole('heading', {
          name: game === 'factorio' ? 'Account and access' : 'Accounts',
          exact: true,
        }),
      ).toBeVisible();
      await expect(page.locator('[data-users]')).toBeVisible();
      await expect(page.locator('[data-password]')).toBeHidden();
      await mySignIn(page);
      await expect(
        page.getByText('This session', {exact: false}),
      ).toBeVisible();
      await expect(
        page.getByLabel('Current password', {exact: true}),
      ).toBeVisible();
      await page.getByRole('button',{name:'Invitations',exact:true}).click();
      await page
        .getByRole('button', {name: 'Create invitation', exact: true})
        .click();
      const link = page.getByLabel('Private invitation link');
      await expect(link).toBeVisible();
      await expect(link).toHaveValue(
        new RegExp(
          '^' +
            origins[game].replaceAll('.', '\\.') +
            (game === 'factorio' ? scope : '') +
            '/#register=',
        ),
      );
      await page.evaluate(() => globalThis.scrollTo(0, 0));
      await page.screenshot({
        path: testInfo.outputPath(game + '-accounts.png'),
        fullPage: true,
      });
      expect(
        await page.evaluate(
          () =>
            globalThis.document.documentElement.scrollWidth >
            globalThis.innerWidth,
        ),
      ).toBe(false);
    },
  );
}

test('password confirmation and renewed CSRF are shared by the scoped account page', async ({
  page,
}) => {
  const writes = [];
  await page.route('**/api/password', (route) => {
    writes.push({
      path: 'password',
      body: route.request().postDataJSON(),
      csrf: route.request().headers()['x-csrf-token'],
    });
    return route.fulfill({
      json: {
        username: 'Preview',
        role: 'admin',
        csrf: 'renewed-fixture-csrf',
        onboarding: {completed: true},
      },
    });
  });
  await page.route('**/api/invitations', (route) => {
    writes.push({
      path: 'invitation',
      csrf: route.request().headers()['x-csrf-token'],
    });
    return route.fulfill({json: {token: 'synthetic-renewed-invitation'}});
  });
  await factorio(page, '#accounts');
  await mySignIn(page);
  await page
    .getByLabel('Current password', {exact: true})
    .fill('old-fixture-password');
  await page
    .getByLabel('New password', {exact: true})
    .fill('new-fixture-password');
  await page
    .getByLabel('Confirm new password', {exact: true})
    .fill('does-not-match');
  await page
    .getByRole('button', {name: 'Change password', exact: true})
    .click();
  await expect(page.locator('.product-feedback')).toContainText('do not match');
  expect(writes).toEqual([]);
  await page
    .getByLabel('Confirm new password', {exact: true})
    .fill('new-fixture-password');
  await page
    .getByRole('button', {name: 'Change password', exact: true})
    .click();
  await expect(page.getByLabel('Current password', {exact: true})).toHaveValue(
    '',
  );
  await page.getByRole('button',{name:'Invitations',exact:true}).click();
  await page
    .getByRole('button', {name: 'Create invitation', exact: true})
    .click();
  await expect(page.getByLabel('Private invitation link')).toBeVisible();
  expect(writes.map((write) => [write.path, write.csrf])).toEqual([
    ['password', 'isolated-preview'],
    ['invitation', 'renewed-fixture-csrf'],
  ]);
});

for (const game of ['factorio', 'rust']) {
  test(
    game +
      ' shares archive and retention controls while preserving schedule confirmation',
    async ({page}, testInfo) => {
      const writes = [];
      await page.route('**/api/schedule', (route) => {
        writes.push(route.request().postDataJSON());
        return route.fulfill({json: {ok: true}});
      });
      if (game === 'factorio') await factorio(page, '#backups');
      else {
        await login(page, 'rust');
        await followPanelLink(page, 'Backups');
      }
      await expect(
        page.getByRole('heading', {name: 'Saved archives', exact: true}),
      ).toBeVisible();
      await expect(
        page.getByRole('button', {name: 'Review cleanup', exact: true}),
      ).toBeVisible();
      await expect(page.locator('#schedule-form .check-label')).toHaveCSS(
        'flex-direction',
        'row',
      );
      await page.getByLabel('Every (hours)', {exact: true}).fill('11');
      await page
        .getByLabel('Create backups on a schedule', {exact: true})
        .check();
      await page
        .getByRole('button', {name: 'Save schedule', exact: true})
        .click();
      if (game === 'rust') {
        await expect(page.getByRole('dialog')).toContainText(
          'save, stop and resume',
        );
        await page.getByRole('button', {name: 'Cancel', exact: true}).click();
        expect(writes).toEqual([]);
        await page
          .getByRole('button', {name: 'Save schedule', exact: true})
          .click();
        await page
          .getByRole('dialog')
          .getByRole('button', {name: 'Continue', exact: true})
          .click();
      }
      await expect.poll(() => writes.length).toBe(1);
      expect(writes[0]).toEqual({
        enabled: true,
        hours: 11,
        keep: 12,
        ...(game === 'rust' ? {confirmDowntime: true} : {}),
      });
      await page.evaluate(() => globalThis.scrollTo(0, 0));
      await page.screenshot({
        path: testInfo.outputPath(game + '-backups.png'),
        fullPage: true,
      });
      expect(
        await page.evaluate(
          () =>
            globalThis.document.documentElement.scrollWidth >
            globalThis.innerWidth,
        ),
      ).toBe(false);
    },
  );
}

test('Rust backup completion refreshes archives without erasing an unsaved schedule', async ({
  page,
}) => {
  let submitted = false,
    backupReads = 0;
  await page.route(/\/api\/jobs(?:\?.*)?$/, (route) => {
    if (route.request().method() === 'POST') submitted = true;
    const job = {
      id: 'synthetic-backup',
      action: 'backup',
      state: 'succeeded',
      message: 'Backup verified',
      started: new Date().toISOString(),
    };
    return route.fulfill({
      json:
        route.request().method() === 'POST'
          ? job
          : {jobs: submitted ? [job] : [], active: null},
    });
  });
  await page.route('**/api/backups', async (route) => {
    backupReads++;
    const response = await route.fetch();
    await route.fulfill({response});
  });
  await login(page, 'rust');
  await followPanelLink(page, 'Backups');
  await page.getByLabel('Every (hours)', {exact: true}).fill('17');
  const before = backupReads;
  await page.getByRole('button', {name: 'Create backup', exact: true}).click();
  await page
    .getByRole('dialog')
    .getByRole('button', {name: 'Continue', exact: true})
    .click();
  await expect.poll(() => backupReads).toBeGreaterThan(before);
  await expect(page.getByLabel('Every (hours)', {exact: true})).toHaveValue(
    '17',
  );
  await expect(
    page.getByRole('button', {name: 'Create backup', exact: true}),
  ).toBeEnabled();
});

test('extracted Factorio views remain navigable inside a remote server scope', async ({
  page,
}, testInfo) => {
  await factorio(page);
  for (const [label, selector] of [
    ['Worlds', '#world-search'],
    ['Players', '#player-form'],
    ['Activity', '#console-form'],
    ['Settings', '#settings-form'],
    ['Map', '#world-map'],
  ]) {
    await followPanelLink(page, label);
    await expect(page.locator(selector)).toBeVisible();
    await expect(page).toHaveURL(
      new RegExp('^' + origins.factorio + scope + '/'),
    );
  }
  await page.screenshot({
    path: testInfo.outputPath('world-map.png'),
    fullPage: true,
  });
});

for (const game of ['rust', 'fleet']) {
  for (const outcome of ['signed-in', 'signed-out', 'network-error']) {
    test(
      game + ' waits for delayed session resolution (' + outcome + ')',
      async ({page}) => {
        let signedUser;
        if (outcome === 'signed-in') {
          const response = await page.request.post(
            origins[game] + '/api/login',
            {
              headers: {origin: origins[game]},
              data: {
                username: game === 'fleet' ? 'Preview' : 'admin',
                password:
                  game === 'fleet'
                    ? 'isolated-panel-preview-password'
                    : 'rust-preview-password',
              },
            },
          );
          expect(response.ok()).toBe(true);
          signedUser = await response.json();
        }
        let release;
        const held = new Promise((resolve) => {
          release = resolve;
        });
        await page.route('**/api/session', async (route) => {
          await held;
          if (outcome === 'network-error') return route.abort('failed');
          return route.fulfill({
            status: outcome === 'signed-in' ? 200 : 401,
            json:
              outcome === 'signed-in' ? signedUser : {error: 'Please sign in.'},
          });
        });
        await page.goto(origins[game]);
        await expect(page.locator('#session-loading')).toBeVisible();
        await expect(page.locator('#auth')).toBeHidden();
        release();
        await expect(page.locator('#session-loading')).toBeHidden();
        if (outcome === 'signed-in')
          await expect(page.locator('.product-shell')).toBeVisible();
        else
          await expect(
            page.getByRole('button', {name: 'Sign in', exact: true}),
          ).toBeVisible();
      },
    );
  }
}

for (const game of ['factorio', 'rust', 'fleet']) {
  test(
    game + ' invitation opens registration without protected session bootstrap',
    async ({page}) => {
      let sessions = 0;
      await page.route('**/api/session', (route) => {
        sessions++;
        return route.abort();
      });
      await page.route('**/api/registration?*', (route) =>
        route.fulfill({json: {owner: false, role: 'viewer'}}),
      );
      await page.goto(
        origins[game] +
          (game === 'factorio' ? scope : '') +
          '/#register=' +
          'a'.repeat(43),
      );
      await expect(page.locator('#session-loading')).toBeHidden();
      await expect(
        page.getByRole('button', {name: 'Create account', exact: true}),
      ).toBeVisible();
      expect(sessions).toBe(0);
    },
  );
}

test('extracted Rust mod tools keep stopped-server restrictions', async ({
  page,
}) => {
  await login(page, 'rust');
  await followPanelLink(page, 'Mods');
  await expect(page.locator('#framework-current')).toContainText('Vanilla');
  await expect(
    page.getByRole('button', {name: 'Install / update plugin', exact: true}),
  ).toBeDisabled();
  await expect(
    page.getByRole('button', {name: 'Save configuration', exact: true}),
  ).toBeDisabled();
  await expect(page.locator('#mods-note')).not.toContainText('Loading');
  await page.getByRole('button', {name: 'Check framework and plugins'}).click();
  await expect(page.locator('#plugin-report')).toContainText('No declared dependency conflicts found');
});

test('extracted fleet host settings preserve a draft across navigation and explicit reload discards it', async ({
  page,
}) => {
  await login(page, 'fleet', 'Preview');
  await followPanelLink(page, 'Host settings');
  await expect(page.locator('#host-budget')).toBeEnabled();
  const budget = await page.locator('#host-budget').inputValue();
  await page.locator('#host-budget').fill('15');
  await followPanelLink(page, 'Servers');
  await followPanelLink(page, 'Host settings');
  await expect(page.locator('#host-budget')).toBeEnabled();
  await expect(page.locator('#host-budget')).toHaveValue('15');
  await page
    .getByRole('button', {name: 'Reload current settings', exact: true})
    .click();
  await expect(page.locator('#host-budget')).toHaveValue(budget);
});

test('assigned-server accounts see only assigned servers and permitted tools', async ({
  page,
}) => {
  await login(page, 'fleet', 'Assigned');
  await expect(page.locator('#servers')).toContainText('Friday factory');
  await expect(page.locator('#servers')).not.toContainText('Island crew');
  await openFleetMenu(page);
  await expect(
    nav(page).getByRole('link', {name: 'Hosts', exact: true}),
  ).toBeHidden();
  await expect(
    nav(page).getByRole('link', {name: 'Host settings', exact: true}),
  ).toBeHidden();
  await expect(
    nav(page).getByRole('link', {name: 'Accounts', exact: true}),
  ).toBeVisible();
  await closeFleetMenu(page);
  await page.getByRole('link', {name: 'Open server', exact: true}).click();
  await expect(
    page.getByRole('button', {name: 'Save now', exact: true}),
  ).toBeEnabled();
  await openFleetMenu(page);
  await expect(
    nav(page).getByRole('link', {name: 'Mods', exact: true}),
  ).toBeHidden();
  await expect(
    nav(page).getByRole('link', {name: 'Settings', exact: true}),
  ).toBeHidden();
  await closeFleetMenu(page);
  const denied = await page.request.get(
    origins.fleet + '/servers/' + 'c'.repeat(32) + '/api/status',
  );
  expect(denied.status()).toBe(404);
  await followPanelLink(page, 'Accounts');
  await expect(
    page.getByRole('heading', {name: 'Signed-in sessions', exact: true}),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', {name: 'Panel accounts', exact: true}),
  ).toBeHidden();
});

test('the shared sidebar connects a fleet server, account tasks and update controls', async ({page}) => {
  await login(page, 'fleet', 'Preview');
  const sidebar = page.locator('.fleet-sidebar');
  const active = sidebar.locator('[aria-current="page"]');
  const server = page.locator('.server-row').filter({hasText: 'Friday factory'}).first();
  await server.getByRole('link', {name: 'Open server'}).click();
  await openFleetMenu(page);
  await expect(active).toHaveText('Overview');
  await expect(sidebar.getByRole('link', {name: 'All servers'})).toHaveAttribute('href', '/');
  await sidebar.getByRole('link', {name: 'All servers'}).click();
  await expect(server).toBeVisible();
  await openFleetMenu(page);
  await expect(active).toHaveText('Servers');
  await followPanelLink(page, 'Accounts');
  await expect(page.getByRole('button', {name: 'People', exact: true})).toHaveAttribute('aria-pressed', 'true');
  const viewer = page.locator('.account-entry').filter({hasText: 'Viewer'});
  await viewer.locator('summary').click();
  await viewer.getByRole('button', {name: 'Remove', exact: true}).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Remove Viewer?');
  await dialog.getByRole('button', {name: 'Cancel'}).click();
  await expect(viewer).toBeVisible();
  await page.getByRole('button', {name: /Invite someone/}).click();
  const role = page.getByLabel('Invitation role');
  await expect(role).toBeFocused();
  await role.selectOption('member');
  await page.getByRole('button', {name: 'People', exact: true}).click();
  await page.getByRole('button', {name: 'Invitations', exact: true}).click();
  await expect(role).toHaveValue('member');
  await followPanelLink(page, 'Updates');
  await expect(page.locator('.update-entry').filter({hasText: 'Friday factory'}).first()
    .getByRole('link', {name: 'Manage updates'})).toHaveAttribute('href', /#settings\/updates$/);
  await openFleetMenu(page);
  await expect(active).toHaveText('Updates');
});

test('administrators can review assigned-server permissions and audit access changes', async ({
  page,
}, testInfo) => {
  await login(page, 'fleet', 'Preview');
  await followPanelLink(page, 'Accounts');
  await page.getByRole('button',{name:'Server access',exact:true}).click();
  const form = page.locator('[data-assignments]');
  await expect(form.locator('[name=username]')).toHaveValue('Assigned');
  await expect(form.locator('[name=scope]')).toHaveValue(
    '/servers/' + 'b'.repeat(32),
  );
  await expect(form.locator('[value="server.view"]')).toBeChecked();
  const groups = form.locator('.permission-group');
  await expect(groups.first().locator('summary')).toContainText('2 selected');
  await expect(form.locator('[value="mods.manage"]')).toBeHidden();
  for (const group of ['Mods and software','Factorio','Rust'])
    await groups.locator('summary').filter({hasText:group}).click();
  await expect(form.locator('[value="mods.manage"]')).toBeVisible();
  await expect(form.locator('[value="images.change"]')).toBeVisible();
  await expect(
    form.locator('[value="application.factorio.map.view"]'),
  ).toBeVisible();
  await expect(
    form.locator('[value="application.rust.framework.manage"]'),
  ).toBeVisible();
  await form.locator('[value="settings.read"]').check();
  await form.locator('[value="application.factorio.map.view"]').check();
  await expect(groups.locator('summary').filter({hasText:'Factorio'})).toContainText('1 selected');
  await page.getByRole('button',{name:'People', exact:true}).click();
  await page.locator('.account-entry').filter({hasText:'Assigned servers'}).locator('summary').click();
  await page.getByRole('button',{name:'Edit server access'}).click();
  await expect(form.locator('[value="settings.read"]')).toBeChecked();
  await expect(form.locator('[value="application.factorio.map.view"]')).toBeChecked();
  await form
    .getByRole('button', {name: 'Save server access', exact: true})
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', {name: 'Continue', exact: true})
    .click();
  await expect(page.locator('.product-feedback')).toContainText(
    'Server access updated',
  );
  await page.getByRole('button',{name:'Audit history',exact:true}).click();
  await page
    .getByRole('button', {name: 'Refresh audit history', exact: true})
    .click();
  await expect(page.locator('[data-audit-events]')).toContainText(
    'account.access',
  );
  await expect(page.locator('[data-audit-events]')).toContainText('Assigned');
  expect(
    await page.evaluate(
      () =>
        globalThis.document.documentElement.scrollWidth <=
        globalThis.innerWidth,
    ),
  ).toBe(true);
  await page.getByRole('button',{name:'Server access',exact:true}).click();
  await page
    .locator('[data-server-access]')
    .screenshot({path: testInfo.outputPath('server-permissions.png')});
  await page.getByRole('button',{name:'Audit history',exact:true}).click();
  await page
    .locator('[data-audit-history]')
    .screenshot({path: testInfo.outputPath('audit-history.png')});
  const session = await (
    await page.request.get(origins.fleet + '/api/session')
  ).json();
  const accounts = await (
      await page.request.get(origins.fleet + '/api/accounts')
    ).json(),
    assigned = accounts.users.find((user) => user.username === 'Assigned');
  expect(assigned.grants['/servers/' + 'b'.repeat(32)]).toContain(
    'settings.read',
  );
  expect(assigned.grants['/servers/' + 'b'.repeat(32)]).toContain(
    'application.factorio.map.view',
  );
  const restored = await page.request.post(origins.fleet + '/api/accounts', {
    headers: {origin: origins.fleet, 'x-csrf-token': session.csrf},
    data: {
      username: 'Assigned',
      operation: 'grants',
      grants: {
        ['/servers/' + 'b'.repeat(32)]: ['server.view', 'server.operate'],
      },
      revision: assigned.accessRevision,
      confirm: true,
    },
  });
  expect(restored.ok()).toBe(true);
  await page
    .locator('[data-audit-filter] [name=search]')
    .fill('nonexistent-actor-fixture');
  await page
    .getByRole('button', {name: 'Refresh audit history', exact: true})
    .click();
  await expect(page.locator('[data-audit-events]')).toContainText(
    'No matching recorded events',
  );
});

test('delegated Factorio mod and game-image tools are explicit and keep panel controls private', async ({
  page,
}) => {
  await page.route('**/api/application-releases', route => route.fulfill({json:{game:'factorio',stable:'2.0.77',stale:false,choices:[{kind:'image',version:'2.0.77',imageRevision:3,image:'ghcr.io/jkenneydaniel/factorio-server:2.0.77-fc.3',channel:'stable',notesUrl:'https://wiki.factorio.com/Version_history/2.0.0#2.0.77'}]}}));
  await page.route('**/api/session', (route) =>
    route.fulfill({
      json: {
        username: 'Assigned',
        role: 'member',
        csrf: 'fixture',
        permissions: ['server.view', 'mods.manage', 'images.change'],
        allowedActions: ['mod-library-install', 'mod-library-recover'],
        onboarding: {completed: true},
      },
    }),
  );
  await page.route('**/api/status', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      json: {
        ...(await response.json()),
        image: 'ghcr.io/jkenneydaniel/factorio-server:2.0.77-fc.2',
      },
    });
  });
  await page.route('**/api/mod-library?*', (route) =>
    route.fulfill({
      json: {
        game: 'factorio',
        source: 'Factorio Mod Portal',
        scope: 'fixture',
        items: [],
        page: 1,
        pages: 1,
        running: true,
        account: {connected: true},
      },
    }),
  );
  await page.goto(origins.factorio + scope + '/#settings');
  await expect(page).toHaveURL(origins.factorio + scope + '/#settings/updates');
  await expect(page.locator('#game-update-form')).toBeVisible();
  await expect(
    page.getByRole('button', {name: 'Review image change', exact: true}),
  ).toBeEnabled();
  await expect(page.locator('#check-panel-updates')).toBeHidden();
  await expect(
    page.getByRole('link', {name: 'General & connection', exact: true}),
  ).toBeHidden();
  await expect(
    page.getByRole('link', {name: 'Diagnostics', exact: true}),
  ).toBeHidden();
  await followPanelLink(page, 'Mods');
  await expect(page.locator('.ml-status')).toContainText('Factorio Mod Portal');
  await expect(page.locator('.ml-account')).toBeHidden();
  await expect(
    page.getByRole('button', {name: 'Save now', exact: true}),
  ).toBeHidden();
});

test('delegated Rust mod access leaves lifecycle and settings ungranted', async ({
  page,
}) => {
  await login(page, 'rust', 'member');
  await openFleetMenu(page);
  await expect(
    nav(page).getByRole('link', {name: 'Mods', exact: true}),
  ).toBeVisible();
  await expect(
    nav(page).getByRole('link', {name: 'Settings', exact: true}),
  ).toBeHidden();
  await expect(page.locator('[data-action=start]')).toBeHidden();
  await followPanelLink(page, 'Mods');
  await expect(page.locator('#framework-current')).toContainText('Vanilla');
  await expect(page.locator('#plugin-upload button')).toBeDisabled();
  const denied = await page.request.get(origins.rust + '/api/settings');
  expect(denied.status()).toBe(403);
});

test('delegated backup listing exposes only granted tools', async ({page}) => {
  await page.route('**/api/session', (route) =>
    route.fulfill({
      json: {
        username: 'Assigned',
        role: 'member',
        csrf: 'fixture',
        permissions: ['server.view', 'backups.read'],
        allowedActions: [],
        onboarding: {completed: true},
      },
    }),
  );
  await page.goto(origins.factorio + scope + '/#backups');
  await expect(
    page.getByRole('heading', {name: 'Saved archives', exact: true}),
  ).toBeVisible();
  await expect(page.locator('[data-backup-create]')).toHaveCount(0);
  await expect(page.locator('#schedule-form')).toHaveCount(0);
  await expect(page.locator('#retention-form')).toHaveCount(0);
});

test('accounts without assignments open their own account tools without server polling', async ({
  page,
}) => {
  const gameRequests = [];
  page.on('request', (request) => {
    if (/\/api\/(status|jobs)(?:$|\?)/.test(request.url()))
      gameRequests.push(request.url());
  });
  await page.route(origins.factorio + '/**/api/session', (route) =>
    route.fulfill({
      json: {
        username: 'Pending',
        role: 'member',
        csrf: 'fixture',
        permissions: [],
        allowedActions: [],
        onboarding: {completed: true},
      },
    }),
  );
  await page.goto(origins.factorio + scope + '/#overview');
  await expect(
    page.getByRole('heading', {name: 'Signed-in sessions', exact: true}),
  ).toBeVisible();
  await openFleetMenu(page);
  await expect(
    nav(page).getByRole('link', {name: 'Overview', exact: true}),
  ).toBeHidden();
  await login(page, 'rust', 'pending');
  await expect(
    page.getByRole('heading', {name: 'Signed-in sessions', exact: true}),
  ).toBeVisible();
  await openFleetMenu(page);
  await expect(
    nav(page).getByRole('link', {name: 'Overview', exact: true}),
  ).toBeHidden();
  expect(gameRequests).toEqual([]);
});

test('broker-isolated hosts require an operator update without offering the legacy privileged helper', async ({
  page,
}) => {
  const id = 'd'.repeat(32);
  await page.route('**/api/hosts/' + id + '/**', (route) => {
    const {pathname} = new URL(route.request().url());
    if (route.request().method() !== 'GET') return route.fallback();
    if (pathname.endsWith('/servers')) return route.fulfill({json: {servers: []}});
    if (pathname.endsWith('/snapshots')) return route.fulfill({json: {snapshots: []}});
    if (pathname.endsWith('/jobs')) return route.fulfill({json: {jobs: [], active: null}});
    return route.fallback();
  });
  await page.route('**/api/hosts', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({
          json: {
            hosts: [
              {
                id: 'a'.repeat(32),
                name: 'This host',
                local: true,
                connected: true,
              },
              {
                id,
                name: 'Isolated host',
                local: false,
                connected: true,
                agentOnly: true,
                aligned: false,
                version: '0.3.5-alpha',
                panelVersion: '0.3.6-alpha',
                agentUpdateSupported: false,
                isolation: 'broker-v1',
              },
            ],
          },
        })
      : route.continue(),
  );
  await login(page, 'fleet', 'Preview');
  await followPanelLink(page, 'Hosts');
  const host = page
    .locator('#hosts-list tr')
    .filter({hasText: 'Isolated host'});
  await expect(
    host.getByRole('button', {
      name: 'Create server on Isolated host',
      exact: true,
    }),
  ).toBeDisabled();
  await host
    .getByRole('button', {name: 'Host details for Isolated host'})
    .click();
  const details = page.getByRole('dialog', {
    name: 'Host details for Isolated host',
  });
  await expect(details).toContainText(
    'An operator must update this host’s broker and management services together.',
  );
  await expect(
    details.getByRole('button', {name: 'Update agent', exact: true}),
  ).toHaveCount(0);
});

function historyFixture(label = 'save', {required = true} = {}) {
  return {
    version: 1,
    scope: 'fixture',
    sources: [{id: 'jobs', label: 'Application operations', available: true}],
    operations: [
      {
        version: 1,
        id: 'jobs:history-fixture',
        source: 'jobs',
        sourceId: 'history-fixture',
        sourceLabel: 'Application operations',
        action: label,
        kind: 'application',
        state: required ? 'interrupted' : 'succeeded',
        phase: required ? 'interrupted' : 'settled',
        actor: 'Operator',
        started: '2026-10-23T12:00:00Z',
        updated: null,
        finished: null,
        message: 'Recorded workflow outcome.',
        recorded: true,
        events: [],
        recovery: {
          required,
          message: 'Review the current outcome.',
          actions: required ? [{id: 'inspect', label: 'Check outcome'}] : [],
        },
      },
    ],
  };
}
test('shared operation history finds loaded records locally and preserves controls and expansion on refresh', async ({
  page,
}, info) => {
  const value = historyFixture('create-backup');
  const sample = value.operations[0];
  Object.assign(sample, {
    actor: 'MixedOperator',
    message: 'Saved literal .* [world]?',
    phase: 'VerifyingSnapshot',
    parentId: 'Parent+42',
  });
  value.operations.push(
    ...Array.from({length: 502}, (_, i) => ({
      ...sample,
      id: 'jobs:loaded-' + i,
      sourceId: 'loaded-' + i,
      parentId: undefined,
      action: 'other-task',
      message: 'Other outcome',
      state: i === 0 ? 'failed' : i === 1 ? 'running' : 'succeeded',
      recovery: {required: i === 0, actions: []},
    })),
  );
  value.sources.push({
    id: 'updates',
    label: 'Image updates',
    available: false,
    message: 'Outcome unavailable.',
  });
  let reads = 0,
    mutations = 0;
  await page.route('**/api/operations', (route) => {
    reads++;
    return route.fulfill({json: value});
  });
  await page.route('**/api/operations/recovery', (route) => {
    mutations++;
    return route.fulfill({status: 409, json: {error: 'No recovery expected'}});
  });
  await factorio(page, '#operations');
  const search = page.getByRole('searchbox', {
      name: 'Find operations',
      exact: true,
    }),
    show = page.getByLabel('Show operations', {exact: true}),
    count = page.locator('[data-operation-count]'),
    list = page.locator('[data-operation-list]');
  await expect(count).toHaveText('503 matching of 503 loaded operations.');
  // Pause fixture polling while proving that local input events make no reads.
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  const before = reads;
  const pages = page.getByRole('navigation', {name: 'List pages'});
  await expect(list.locator('details')).toHaveCount(23);
  await pages.getByRole('button', {name: 'Next'}).click();
  await expect(pages.getByRole('status')).toHaveText('Showing 21–40 of 500');
  await expect(list.locator('[data-id="jobs:history-fixture"]')).toBeVisible();
  await expect(list.locator('[data-operation-state="running"]')).toBeVisible();
  await expect(list.locator('details')).toHaveCount(23);
  for (const query of [
    ' CREATE-BACKUP ',
    'create backup',
    'mixedoperator',
    'application operations',
    '.* [WORLD]?',
    'verifyingsnapshot',
    'jobs:history-fixture',
    'history-fixture',
    'PARENT+42',
  ]) {
    await search.fill(query);
    await expect(list.locator('details')).toHaveCount(
      ['mixedoperator', 'application operations', 'verifyingsnapshot'].includes(
        query,
      )
        ? 23
        : 1,
    );
  }
  await show.selectOption('succeeded');
  await expect(count).toHaveText('0 matching of 503 loaded operations.');
  await expect(page.locator('[data-operation-sources]')).toContainText(
    'Image updates: Outcome unavailable.',
  );
  await search.press('Escape');
  await expect(show).toHaveValue('succeeded');
  await expect(count).toHaveText('500 matching of 503 loaded operations.');
  for (const [filter, total] of [
    ['failed', 1],
    ['interrupted', 1],
    ['review', 2],
    ['active', 1],
  ]) {
    await show.selectOption(filter);
    await expect(count).toHaveText(
      total + ' matching of 503 loaded operations.',
    );
  }
  await search.fill('succeeded');
  await expect(count).toHaveText('0 matching of 503 loaded operations.');
  await page.getByRole('button', {name: 'Clear filters', exact: true}).focus();
  await page.keyboard.press('Enter');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await expect(show).toHaveValue('all');
  await search.fill('Parent+42');
  await list.locator('summary').click();
  await search.fill('no match');
  await expect(count).toHaveText('0 matching of 503 loaded operations.');
  await search.fill('Parent+42');
  await expect(list.locator('details')).toHaveAttribute('open', '');
  expect(reads).toBe(before);
  expect(mutations).toBe(0);
  await show.selectOption('interrupted');
  await search.focus();
  await search.evaluate((input) => input.setSelectionRange(2, 6));
  value.operations.push({...sample, id: 'jobs:new', parentId: 'Parent+42'});
  // Trigger refresh without moving focus away from the input.
  await page
    .locator('[data-operation-refresh]')
    .evaluate((button) => button.click());
  await expect(count).toHaveText('2 matching of 504 loaded operations.');
  await expect(search).toBeFocused();
  expect(
    await search.evaluate((input) => [
      input.selectionStart,
      input.selectionEnd,
    ]),
  ).toEqual([2, 6]);
  await expect(show).toHaveValue('interrupted');
  await expect(list.locator('details').first()).toHaveAttribute('open', '');
  expect(reads).toBe(before + 1);
  expect(mutations).toBe(0);
  await page.screenshot({
    path: info.outputPath('operation-find.png'),
    fullPage: true,
  });
  expect(
    await search.evaluate((input) => {
      const r = input.getBoundingClientRect();
      return r.left >= 0 && r.right <= globalThis.innerWidth;
    }),
  ).toBe(true);
});

test('shared operation history filters workflows and reviews recovery inside the Factorio server scope', async ({
  page,
}, testInfo) => {
  const value = historyFixture();
  const requests = [];
  await page.route('**/api/operations', (route) =>
    route.fulfill({json: value}),
  );
  await page.route('**/api/operations/recovery', (route) => {
    requests.push({
      url: route.request().url(),
      body: route.request().postDataJSON(),
    });
    const operation = requests.at(-1).body.operation;
    if (operation === 'inspect')
      value.operations[0].recovery.actions.push({
        id: 'acknowledge',
        label: 'Acknowledge review',
      });
    if (operation === 'acknowledge')
      value.operations[0].recovery.required = false;
    return route.fulfill({json: value.operations[0]});
  });
  await factorio(page);
  await followPanelLink(page, 'Operations');
  await page
    .getByLabel('Show operations', {exact: true})
    .selectOption('review');
  await page.locator('[data-operation-list] summary').click();
  await page.getByRole('button', {name: 'Check outcome', exact: true}).click();
  await expect(
    page.getByRole('button', {name: 'Acknowledge review', exact: true}),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath('operation-history.png'),
    fullPage: true,
  });
  await page
    .getByRole('button', {name: 'Acknowledge review', exact: true})
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', {name: 'Continue', exact: true})
    .click();
  await expect(page.locator('[data-operation-list]')).toContainText(
    'No matching recorded operations',
  );
  expect(requests.map((request) => request.body.operation)).toEqual([
    'inspect',
    'acknowledge',
  ]);
  expect(
    requests.every(
      (request) =>
        request.url === origins.factorio + scope + '/api/operations/recovery',
    ),
  ).toBe(true);
  await page.getByLabel('Show operations', {exact: true}).selectOption('all');
  await expect(page.locator('[data-operation-list] [data-state]')).toHaveText(
    'interrupted',
  );
});
test('shared Rust operation history keeps an unavailable workflow explicit until a successful refresh', async ({
  page,
}) => {
  let unavailable = true;
  await page.route('**/api/operations', (route) =>
    route.fulfill({
      json: unavailable
        ? {
            version: 1,
            operations: [],
            sources: [
              {
                id: 'updates',
                label: 'Image updates',
                available: false,
                message: 'Outcome unavailable.',
              },
            ],
          }
        : historyFixture('backup', {required: false}),
    }),
  );
  await login(page, 'rust');
  await followPanelLink(page, 'Operations');
  await expect(page.locator('[data-operation-sources]')).toContainText(
    'Image updates: Outcome unavailable',
  );
  await page.getByRole('searchbox', {name: 'Find operations'}).fill('BACKUP');
  await page
    .getByLabel('Show operations', {exact: true})
    .selectOption('succeeded');
  await expect(page.locator('[data-operation-count]')).toHaveText(
    '0 matching of 0 loaded operations.',
  );
  await expect(page.locator('[data-operation-sources]')).toContainText(
    'Image updates: Outcome unavailable',
  );
  unavailable = false;
  await page
    .getByRole('button', {name: 'Refresh history', exact: true})
    .click();
  await expect(page.locator('[data-operation-list]')).toContainText('backup');
  await expect(
    page.getByRole('searchbox', {name: 'Find operations'}),
  ).toHaveValue('BACKUP');
  await expect(page.locator('[data-operation-count]')).toHaveText(
    '1 matching of 1 loaded operations.',
  );
  await expect(page.locator('[data-operation-sources]')).toBeEmpty();
});
test('fleet operation history clears stale counts and expansion across hosts with identical public IDs', async ({
  page,
}) => {
  const hostId = 'c'.repeat(32),
    remotePrefix = '/hosts/' + hostId;
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  await page.route('**/api/hosts', async (route) => {
    const response = await route.fetch(),
      value = await response.json();
    value.hosts.push({
      id: hostId,
      name: 'Other fixture host',
      local: false,
      connected: false,
    });
    await route.fulfill({json: value});
  });
  await page.route('**/api/operations', (route) =>
    route.fulfill({json: historyFixture('local-backup')}),
  );
  await page.route('**/api/hosts/' + hostId + '/operations', async (route) => {
    await held;
    await route.fulfill({json: historyFixture('remote-backup')});
  });
  await login(page, 'fleet', 'Preview');
  await followPanelLink(page, 'Operations');
  const list = page.locator('[data-operation-list]'),
    count = page.locator('[data-operation-count]'),
    host = page.locator('#operations-view').getByLabel('Host', {exact: true}),
    search = page.getByRole('searchbox', {name: 'Find operations'});
  await list.locator('summary').click();
  await search.fill('history-fixture');
  await page
    .getByLabel('Show operations', {exact: true})
    .selectOption('interrupted');
  await host.selectOption(remotePrefix);
  await expect(list).toBeEmpty();
  await expect(count).toHaveText('Loading operations…');
  await expect(search).toHaveValue('history-fixture');
  await page.getByRole('button', {name: 'Clear filters', exact: true}).click();
  await expect(host).toHaveValue(remotePrefix);
  await expect(search).toBeFocused();
  await expect(count).toHaveText('Loading operations…');
  release();
  await expect(list).toContainText('remote backup');
  await expect(count).toHaveText('1 matching of 1 loaded operations.');
  await expect(list.locator('details')).not.toHaveAttribute('open', '');
  await list.locator('summary').click();
  await host.selectOption('');
  await expect(list).toContainText('local backup');
  await expect(list.locator('details')).not.toHaveAttribute('open', '');
});
test('fleet history failures wait for a deliberate retry and retain the selected filters', async ({page}) => {
  let reads = 0;
  await page.clock.install();
  await page.route('**/api/operations', route => ++reads === 1
    ? route.fulfill({status: 503, json: {error: 'History unavailable.'}})
    : route.fulfill({json: historyFixture('fleet-backup')}));
  await login(page, 'fleet', 'Preview');
  await followPanelLink(page, 'Operations');
  const error = page.locator('[data-operation-error]');
  await expect(error).toContainText('History unavailable.');
  await expect(page.locator('[data-operation-count]')).toBeEmpty();
  const search = page.getByRole('searchbox', {name: 'Find operations'});
  expect((await search.boundingBox()).width).toBeGreaterThan(150);
  await search.fill('backup');
  await page.clock.runFor(11000);
  expect(reads).toBe(1);
  await page.getByRole('button', {name: 'Refresh history'}).click();
  await expect(page.locator('[data-operation-list]')).toContainText('fleet backup');
  await expect(error).toBeHidden();
  await expect(search).toHaveValue('backup');
  expect(reads).toBe(2);
});

test('fleet keeps jobs and recovery visible while Operations history waits for a refresh', async ({page}) => {
  const history = historyFixture('fleet-backup', {required: false});
  const job = {id: 'live', action: 'create', state: 'running', message: 'Creating a fixture server'};
  let historyReads = 0;
  await page.route('**/api/operations', (route) => {
    historyReads++;
    return route.fulfill({json: history});
  });
  await page.route(/\/api\/jobs(?:\?.*)?$/, (route) => {
    expect(new URL(route.request().url()).searchParams.get('progress')).toBe('1');
    return route.fulfill({json: {jobs: [job], active: job.state === 'running' ? job : null}});
  });
  await page.clock.install();
  await login(page, 'fleet', 'Preview');
  await expect(page.locator('.product-operation')).toContainText(job.message);
  expect(historyReads).toBe(0);
  await followPanelLink(page, 'Operations');
  await expect(page.locator('[data-operation-list]')).toContainText('fleet backup');
  expect(historyReads).toBe(1);

  job.state = 'interrupted';
  job.recovery = {required: true, message: 'Review the fixture server.'};
  await page.clock.runFor(12_000);
  await expect(page.locator('.product-operation')).toBeHidden();
  await expect(page.locator('.product-recovery')).toContainText(job.recovery.message);
  expect(historyReads).toBe(1);
  await page.getByRole('button', {name: 'Refresh history', exact: true}).click();
  await expect.poll(() => historyReads).toBe(2);
});

for (const username of ['Viewer', 'Assigned'])
  test(
    'fleet operation history preserves visibility and host access for ' +
      username,
    async ({page}) => {
      let reads = 0;
      await page.route('**/api/operations', (route) => {
        reads++;
        return route.continue();
      });
      await login(page, 'fleet', username);
      const operations = nav(page).getByRole('link', {
        name: 'Operations',
        exact: true,
      });
      await openFleetMenu(page);
      await expect(operations).toBeHidden();
      await closeFleetMenu(page);
      await page.goto(origins.fleet + '/#operations');
      await expect(page).toHaveURL(origins.fleet + '/#servers');
      await expect(
        page.getByRole('searchbox', {name: 'Find operations'}),
      ).toBeHidden();
      expect(reads).toBe(0);
      expect(
        (
          await page.request.get(
            origins.fleet + '/api/hosts/' + 'a'.repeat(32) + '/operations',
          )
        ).status(),
      ).toBe(403);
    },
  );

test('fleet operation history drops a delayed previous host result and keeps recovery on the selected host', async ({
  page,
}) => {
  const hostId = 'c'.repeat(32);
  let release, started;
  const held = new Promise((resolve) => {
      release = resolve;
    }),
    requested = new Promise((resolve) => {
      started = resolve;
    }),
    recoveries = [];
  await page.route('**/api/hosts', async (route) => {
    const response = await route.fetch(),
      value = await response.json();
    value.hosts.push({
      id: hostId,
      name: 'Other fixture host',
      local: false,
      connected: false,
    });
    return route.fulfill({json: value});
  });
  await page.route('**/api/operations', async (route) => {
    started();
    await held;
    return route.fulfill({json: historyFixture('stale-local-result')});
  });
  await page.route('**/api/hosts/' + hostId + '/operations', (route) =>
    route.fulfill({json: historyFixture('remote-backup')}),
  );
  await page.route(
    '**/api/hosts/' + hostId + '/operations/recovery',
    (route) => {
      recoveries.push(route.request().url());
      return route.fulfill({json: {ok: true}});
    },
  );
  await login(page, 'fleet', 'Preview');
  await followPanelLink(page, 'Operations');
  await requested;
  await page
    .locator('#operations-view')
    .getByLabel('Host', {exact: true})
    .selectOption('/hosts/' + hostId);
  await expect(page.locator('[data-operation-list]')).toContainText(
    'remote backup',
  );
  release();
  await expect(page.locator('[data-operation-list]')).not.toContainText(
    'stale local result',
  );
  await page.locator('[data-operation-list] summary').click();
  await page.getByRole('button', {name: 'Check outcome', exact: true}).click();
  await expect.poll(() => recoveries.length).toBe(1);
  expect(recoveries[0]).toBe(
    origins.fleet + '/api/hosts/' + hostId + '/operations/recovery',
  );
});

test('a non-game application receives the same operation history from its definition without custom browser code', async ({
  page,
}) => {
  // This case also runs independently of the suite's earlier creation journey.
  await page.route('**/api/operations', (route) =>
    route.fulfill({
      json: historyFixture('application-backup', {required: false}),
    }),
  );
  await page.goto(origins.application);
  await page.getByLabel('Username', {exact: true}).fill('Owner');
  await page
    .getByLabel('Password', {exact: true})
    .fill('application-preview-password');
  await page.getByRole('button', {name: 'Sign in', exact: true}).click();
  await expect(page.locator('.product-shell')).toBeVisible();
  // Seed a real controller job independently of earlier suite journeys. The
  // browser route above remains deterministic; page.request uses the real API.
  const session = await (
      await page.request.get(origins.application + '/api/session')
    ).json(),
    configuration = await (
      await page.request.get(origins.application + '/api/settings')
    ).json();
  const accepted = await page.request.post(origins.application + '/api/jobs', {
    headers: {origin: origins.application, 'x-csrf-token': session.csrf},
    data: {
      action: 'save-settings',
      params: {
        values: {
          ...configuration.values,
          applicationName: 'History projection ' + Date.now(),
        },
        revision: configuration.revision,
      },
    },
  });
  expect(accepted.status()).toBe(202);
  const job = await accepted.json();
  await expect
    .poll(async () => {
      const snapshot = await (
        await page.request.get(origins.application + '/api/jobs')
      ).json();
      return (
        !snapshot.active &&
        snapshot.jobs.find((item) => item.id === job.id)?.state
      );
    })
    .toBe('succeeded');
  await followPanelLink(page, 'Operations');
  await expect(
    page.getByRole('heading', {name: 'Operation history', exact: true}),
  ).toBeVisible();
  await expect(page.locator('[data-operation-sources]')).toBeEmpty();
  await page
    .getByRole('searchbox', {name: 'Find operations'})
    .fill('APPLICATION BACKUP');
  await page
    .getByLabel('Show operations', {exact: true})
    .selectOption('succeeded');
  await expect(page.locator('[data-operation-count]')).toHaveText(
    '1 matching of 1 loaded operations.',
  );
  await page.getByRole('searchbox', {name: 'Find operations'}).fill('no-match');
  await expect(page.locator('[data-operation-count]')).toHaveText(
    '0 matching of 1 loaded operations.',
  );
  const response = await page.request.get(
    origins.application + '/api/operations',
  );
  expect(response.status()).toBe(200);
  const feed = await response.json();
  expect(feed.version).toBe(1);
  expect(feed.sources).toContainEqual({
    id: 'jobs',
    label: 'Application operations',
    available: true,
  });
  // jobOperation projects the accepted job's canonical action and stable ID.
  expect(feed.operations).toContainEqual(
    expect.objectContaining({
      id: 'jobs:' + job.id,
      source: 'jobs',
      sourceId: job.id,
      action: job.action,
      state: 'succeeded',
    }),
  );
});

test('native update progress and specialized recovery share the global shell without submitting a game operation', async ({
  page,
}) => {
  const native = {
    id: 'updates:independent-worker',
    source: 'updates',
    sourceId: 'independent-worker',
    action: 'game-image-update',
    state: 'running',
    message: 'Verifying the independent replacement',
  };
  const recovery = [];
  let jobs = 0, historyReads = 0;
  await page.route('**/api/operations', (route) => {
    historyReads++;
    return route.fulfill({json: historyFixture('archived-backup')});
  });
  await page.route(/\/api\/jobs(?:\?.*)?$/, (route) => {
    if (route.request().method() === 'POST') {
      jobs++;
      return route.fulfill({
        status: 409,
        json: {error: 'No game operation expected.'},
      });
    }
    const query = new URL(route.request().url()).searchParams;
    expect(query.get('workflows')).toBe('1');
    expect(query.get('progress')).toBe('1');
    return route.fulfill({
      json: {
        jobs: [],
        active: null,
        workflow: {
          operations: [native],
          sources: [{id: 'updates', available: true}],
        },
      },
    });
  });
  await page.route('**/api/operations/recovery', (route) => {
    recovery.push({
      url: route.request().url(),
      body: route.request().postDataJSON(),
    });
    return route.fulfill({json: native});
  });
  await page.clock.install();
  await factorio(page);
  await expect(page.locator('.product-operation')).toContainText(
    native.message,
  );
  await expect(page.locator('[data-action=start]')).toBeDisabled();
  expect(historyReads).toBe(0);
  await followPanelLink(page, 'Operations');
  await expect(page.locator('[data-operation-list]')).toContainText('archived backup');
  expect(historyReads).toBe(1);
  native.state = 'interrupted';
  native.recovery = {
    required: true,
    message: 'Restore the recorded backup explicitly.',
    actions: [
      {id: 'inspect', label: 'Inspect update outcome'},
      {id: 'open', label: 'Open backup recovery', href: '#backups'},
    ],
  };
  await page.clock.runFor(12_000);
  await expect(page.locator('.product-operation')).toBeHidden();
  expect(historyReads).toBe(1);
  await page
    .getByRole('button', {name: 'Inspect update outcome', exact: true})
    .click();
  await expect.poll(() => recovery.length).toBe(1);
  expect(recovery[0].url).toBe(
    origins.factorio + scope + '/api/operations/recovery',
  );
  expect(recovery[0].body).toEqual({
    source: 'updates',
    id: 'independent-worker',
    operation: 'inspect',
    confirm: true,
  });
  await expect(
    page.getByRole('button', {
      name: 'I’ve reviewed this operation',
      exact: true,
    }),
  ).toHaveCount(0);
  await page
    .getByRole('link', {name: 'Open backup recovery', exact: true})
    .click();
  await expect(page).toHaveURL(origins.factorio + scope + '/#backups');
  expect(jobs).toBe(0);
});

for (const feature of [
  {name: 'view', permission: null, actions: []},
  {
    name: 'generate',
    permission: 'application.factorio.map.generate',
    actions: ['refresh-map'],
  },
  {name: 'pins', permission: 'application.factorio.map.pins', actions: []},
  {
    name: 'tracking',
    permission: 'application.factorio.map.tracking',
    actions: ['live-tracking'],
  },
]) {
  test(
    'Factorio package map access separates ' + feature.name + ' controls',
    async ({page}) => {
      await page.route('**/api/session', (route) =>
        route.fulfill({
          json: {
            username: 'Assigned',
            role: 'member',
            csrf: 'fixture',
            permissions: [
              'server.view',
              'application.factorio.map.view',
              ...(feature.permission ? [feature.permission] : []),
            ],
            allowedActions: feature.actions,
            onboarding: {completed: true},
          },
        }),
      );
      await page.goto(origins.factorio + scope + '/#map');
      await expect(page.locator('#world-map')).toBeVisible();
      await expect(page.locator('#pin-form')).toHaveCount(
        feature.name === 'pins' ? 1 : 0,
      );
      await expect(page.locator('#toggle-live-players')).toHaveCount(
        feature.name === 'tracking' ? 1 : 0,
      );
      await expect(page.locator('[data-map-refresh]')).toHaveCount(
        feature.name === 'generate' ? 1 : 0,
      );
      await expect(page.locator('[data-action=start]')).toHaveCount(0);
    },
  );
}

test('world management alone does not expose the Factorio map or fetch its data', async ({
  page,
}) => {
  const requests = [];
  page.on('request', (request) => {
    if (/\/api\/(map|map-status|live-players)(?:$|\?)/.test(request.url()))
      requests.push(request.url());
  });
  await page.route('**/api/session', (route) =>
    route.fulfill({
      json: {
        username: 'Assigned',
        role: 'member',
        csrf: 'fixture',
        permissions: ['server.view', 'worlds.manage'],
        allowedActions: ['create', 'switch', 'world-options'],
        onboarding: {completed: true},
      },
    }),
  );
  await page.goto(origins.factorio + scope + '/#map');
  await expect(page).toHaveURL(origins.factorio + scope + '/#overview');
  await openFleetMenu(page);
  await expect(
    nav(page).getByRole('link', {name: 'Map', exact: true}),
  ).toHaveCount(0);
  expect(requests).toEqual([]);
});

for (const username of ['framework', 'plugins', 'configuration']) {
  test(
    'Rust package controls expose only the assigned ' + username + ' tools',
    async ({page}) => {
      await page.route('**/api/status', async (route) => {
        const response = await route.fetch();
        await route.fulfill({
          json: {...(await response.json()), running: false},
        });
      });
      await page.route('**/api/mods', async (route) => {
        const response = await route.fetch();
        await route.fulfill({
          json: {
            ...(await response.json()),
            available: true,
            imageCapable: true,
          },
        });
      });
      await page.route('**/api/mod-library?*', (route) =>
        route.fulfill({
          json: {
            game: 'rust',
            source: 'Fixture catalogue',
            scope: 'fixture',
            items: [],
            page: 1,
            pages: 1,
            running: false,
          },
        }),
      );
      await login(page, 'rust', username);
      await followPanelLink(page, 'Mods');
      await expect(page.locator('#framework-current')).toContainText('Vanilla');
      await expect(page.locator('#framework button[type=submit]')).toBeEnabled({
        enabled: username === 'framework',
      });
      await expect(page.locator('#plugin-upload button')).toBeEnabled({
        enabled: username === 'plugins',
      });
      await expect(page.locator('#load-plugin-config')).toBeEnabled({
        enabled: username === 'configuration',
      });
      await expect(page.locator('#plugin-config [name=source]')).toBeEnabled({
        enabled: username === 'configuration',
      });
      await expect(page.locator('#mod-library')).toBeVisible({
        visible: username === 'plugins',
      });
      await openFleetMenu(page);
      await expect(
        nav(page).getByRole('link', {name: 'Settings', exact: true}),
      ).toHaveCount(0);
      await expect(page.locator('[data-action=start]')).toHaveCount(0);
    },
  );
}

for (const allowed of [false, true]) {
  test(
    'Factorio saved terrain previews require map viewing: ' + allowed,
    async ({page}) => {
      const images = [];
      page.on('request', (request) => {
        if (request.url().includes('/api/preview?')) images.push(request.url());
      });
      await page.route('**/api/session', (route) =>
        route.fulfill({
          json: {
            username: 'Assigned',
            role: 'member',
            csrf: 'fixture',
            permissions: [
              'server.view',
              ...(allowed ? ['application.factorio.map.view'] : []),
            ],
            allowedActions: [],
            onboarding: {completed: true},
          },
        }),
      );
      await page.route('**/api/worlds', async (route) => {
        const response = await route.fetch(),
          value = await response.json();
        value.worlds.forEach((world, index) => {
          world.hasPreview = index === 0;
        });
        await route.fulfill({json: value});
      });
      await page.route('**/api/preview?*', (route) =>
        route.fulfill({
          contentType: 'image/png',
          body: Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aFOsAAAAASUVORK5CYII=',
            'base64',
          ),
        }),
      );
      await page.goto(origins.factorio + scope + '/#worlds');
      await expect(page.locator('#world-results tbody tr')).not.toHaveCount(0);
      await expect(page.locator('#world-results img')).toHaveCount(
        allowed ? 1 : 0,
      );
      await expect(page.locator('[data-preview]')).toHaveCount(allowed ? 1 : 0);
      if (allowed) {
        await page.locator('[data-preview]').click();
        await expect(page.locator('#preview-dialog')).toBeVisible();
        expect(images.length).toBeGreaterThan(0);
      } else expect(images).toEqual([]);
    },
  );
}

test('audit history replaces rows per cursor and retains the submitted search until refresh', async ({page}, info) => {
  const reads = [];
  await page.route(/\/api\/(?:operation-)?audit(?:\?|$)/, (route) => {
    const url = new URL(route.request().url());
    const search = url.searchParams.get('search'),
      before = Number(url.searchParams.get('before')) || 101;
    reads.push({search, before, source: url.pathname.split('/').at(-1)});
    const events = Array.from({length: 55}, (_, index) => ({
      at: '2026-11-17T16:00:00Z',
      actor: 'Fixture actor',
      action: 'fixture.action.' + (100 - index),
      target: 'panel',
      outcome: 'succeeded',
      sequence: 100 - index,
    })).filter((event) => event.sequence < before && event.action.includes(search));
    return route.fulfill({
      json: {events: events.slice(0, 50), nextBefore: events.length > 50 ? events[49].sequence : null, limit: 10000},
    });
  });
  await factorio(page, '#accounts');
  await page.getByRole('button',{name:'Audit history',exact:true}).click();
  const audit = page.locator('[data-audit-history]'),
    rows = audit.locator('tbody tr'),
    older = audit.getByRole('button', {name: 'Older events'}),
    newer = audit.getByRole('button', {name: 'Newer events'});
  await expect(rows).toHaveCount(50);
  await audit.evaluate((element) => {
    const section = element.closest('section');
    const header = globalThis.document.querySelector('.product-shell');
    globalThis.scrollTo(0, section.getBoundingClientRect().top + globalThis.scrollY - header.offsetHeight - 12);
  });
  await page.screenshot({path: info.outputPath('compact-audit-history.png')});
  await expect(newer).toBeDisabled();
  await audit.getByLabel('Filter actor, action or server').fill('fixture.action.99');
  await audit.getByRole('combobox', {name: 'History', exact: true}).selectOption('operation-audit');
  await older.click();
  await expect(rows).toHaveCount(5);
  await expect(rows.first()).toContainText('fixture.action.50');
  await expect(older).toBeDisabled();
  expect(reads.at(-1)).toEqual({search: '', before: 51, source: 'audit'});
  await newer.click();
  await expect(rows).toHaveCount(50);
  await audit.getByRole('button', {name: 'Refresh audit history'}).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('fixture.action.99');
  expect(reads.at(-1)).toEqual({search: 'fixture.action.99', before: 101, source: 'operation-audit'});
});

test('Overview shows authorized observations and switches equivalent sections by host', async ({page},info)=>{
  const host='c'.repeat(32),id='d'.repeat(32);
  const server={id,name:'South factory',game:'factorio',state:'installed'};
  await page.route(origins.factorio+'/api/hosts',route=>route.fulfill({json:{hosts:[
    {id:host,name:'Remote',connected:true},{name:'Home',local:true,connected:true}
  ]}}));
  await page.route(origins.factorio+'/api/hosts/'+host+'/servers',route=>route.fulfill({json:{servers:[server,{...server,name:'Gone',state:'removed'}]}}));
  await page.route(origins.factorio+'/api/servers',route=>route.fulfill({json:{servers:[{...server,name:'Local world',game:'rust'}]}}));
  await page.route('**/api/backups',route=>route.fulfill({json:{health:{count:2,verifiedCount:1,latestAt:'2026-10-20T02:00:00Z',nextScheduledAt:'2026-10-20T08:00:00Z'},schedule:{enabled:true}}}));
  await page.route('**/api/jobs?*',route=>route.fulfill({json:{
    jobs:[],active:null,recent:new URL(route.request().url()).searchParams.has('recent')?[{id:'jobs:x',action:'save',state:'succeeded',message:'Synthetic save completed',updated:'2026-10-20T03:00:00Z'}]:[]
  }}));
  await page.clock.install();
  await factorio(page);
  await expect(page.locator('#jobs')).toContainText('Synthetic save completed');
  await expect(page.locator('[data-action=start]')).toBeHidden();
  await expect(page.locator('[data-health]')).toContainText('Next scheduled');
  await expect(page.locator('[data-health]')).toContainText('1 verified archive');
  await page.clock.runFor(6500);
  await expect(page.locator('[data-trends] svg').first()).toBeVisible();
  await page.screenshot({path:info.outputPath('overview.png')});
  await followPanelLink(page,'Settings');
  await page.locator('#application-sections a[href="#settings/updates"]').click();
  await expect(page.getByRole('heading',{name:'Updates',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Switch server'}).click();
  const dialog=page.getByRole('dialog');
  await expect(dialog.getByRole('link',{name:/South factory/})).toHaveAttribute('href','/hosts/'+host+'/servers/'+id+'/#settings/updates');
  await expect(dialog.getByRole('link',{name:/Local world/})).toHaveAttribute('href','/servers/'+id+'/#overview');
  await expect(dialog.getByText(/Gone/)).toHaveCount(0);
  await dialog.getByRole('searchbox').fill('remote');
  await expect(dialog.getByRole('link',{name:/Local world/})).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.route('**/api/backups',route=>route.fulfill({json:{
    health:{count:0,alerts:['No recent backup']},schedule:{enabled:false}
  }}));
  await followPanelLink(page,'Overview');
  await expect(page.locator('[data-health]')).toContainText('No recent backup');
  await expect(page.locator('[data-health]')).toContainText('Schedule off');
});

test('member switcher uses assigned inventory and Overview avoids forbidden reads',async({page})=>{
  const reads=[];
  page.on('request',request=>{const path=new URL(request.url()).pathname;if(/\/api\/(hosts|servers|backups|operations)$/.test(path))reads.push(path);});
  await page.route('**/api/session',route=>route.fulfill({json:{username:'Assigned',role:'member',permissions:['server.view']}}));
  await page.route('**/api/assigned-servers',route=>route.fulfill({json:{servers:[
    {name:'Granted',game:'factorio',manageUrl:scope+'/'},
    {name:'Invalid',game:'factorio',manageUrl:'https://example.test/'}
  ]}}));
  await page.goto(origins.factorio+scope+'/#overview');
  await expect(page.locator('[data-protection]')).toBeHidden();
  await page.getByRole('button',{name:'Switch server'}).click();
  await expect(page.getByRole('link',{name:/Granted/})).toHaveAttribute('href',scope+'/#overview');
  await expect(page.getByText('Invalid')).toHaveCount(0);
  expect(reads).toEqual([]);
});

test('people filters and saved-access comparison work without changing any grants',async({page},info)=>{
  await login(page,'fleet','Preview');
  await followPanelLink(page,'Accounts');
  const search=page.getByRole('searchbox',{name:'Search accounts'});
  await search.fill('Viewer');
  await expect(page.locator('.account-entry:visible')).toHaveCount(1);
  await page.getByLabel('Filter by role').selectOption('member');
  await expect(page.locator('[data-no-users]')).toBeVisible();
  await search.clear();
  await expect(page.locator('.account-entry:visible')).toHaveCount(1);
  await page.locator('.account-entry:visible summary').click();
  const drawer=page.getByRole('dialog',{name:'Manage Assigned'});
  await expect(drawer).toBeVisible();
  await drawer.getByText('Edit server access').click();
  await page.getByText('Compare saved access across servers').click();
  const matrix=page.getByRole('region',{name:'Saved server access'});
  await expect(matrix.getByRole('table')).toBeVisible();
  await expect(matrix).toContainText('Allowed');
  await expect(matrix).toContainText('Friday factory');
  const draft=page.locator('[data-assignments] [data-draft]');
  const permission=page.locator('[data-assignments] [value="settings.read"]');
  await permission.click();
  await expect(draft).toBeVisible();
  await permission.click();
  await expect(draft).toBeHidden();
  await matrix.scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath('access-matrix.png')});
  await mySignIn(page);
  await expect(page.locator('[data-password]')).toBeVisible();
});

test('opening another account from People clears the previous access draft indicator',async({page})=>{
  await page.route('**/api/accounts',async route=>{
    const response=await route.fetch();
    const accounts=await response.json();
    accounts.users.push({username:'Second',role:'member',grants:{}});
    await route.fulfill({response,json:accounts});
  });
  await login(page,'fleet','Preview');
  await followPanelLink(page,'Accounts');
  await page.getByRole('button',{name:'Server access',exact:true}).click();
  const form=page.locator('[data-assignments]');
  await form.locator('[value="settings.read"]').click();
  await expect(form.locator('[data-draft]')).toBeVisible();
  await page.getByRole('button',{name:'People',exact:true}).click();
  await page.locator('.account-entry summary').filter({hasText:'Second'}).click();
  await page.getByRole('button',{name:'Edit server access'}).click();
  await expect(form.locator('[name=username]')).toHaveValue('Second');
  await expect(form.locator('[value="settings.read"]')).not.toBeChecked();
  await expect(form.locator('[data-draft]')).toBeHidden();
});

test('Laravel Overview uses the combined health check, web address and container readings', async ({page},info)=>{
  const {selectedApplication}=await import('../../applications/index.js');
  const {publicContract}=await import('../../core/game-contract.js');
  await page.route('**/application-definition.json',route=>route.fulfill({json:publicContract(selectedApplication('laravel'))}));
  await page.route('**/api/status',route=>route.fulfill({json:{
    name:'Synthetic Laravel',connection:'app.example.test:8080',running:true,ready:true,summary:{state:'ready'},
    services:[{id:'web',ready:true,checks:{web:true,worker:true,scheduler:true,completed:true}}],cpu:3.1,memory:104857600
  }}));
  await page.goto(origins.application);
  await page.getByLabel('Username',{exact:true}).fill('Owner');
  await page.getByLabel('Password',{exact:true}).fill('application-preview-password');
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.locator('#game-address')).toHaveText('app.example.test:8080');
  await expect(page.locator('[data-fields]')).toContainText('HTTP, worker & scheduler (combined)');
  await expect(page.locator('[data-fields]')).toContainText('Healthy');
  await expect(page.locator('[data-trends]')).toContainText('100.0 MiB');
  await expect(page.locator('[data-trends]')).not.toContainText('Players');
  for (const label of ['HTTP and SQLite','Queue worker','Scheduler','Job completion'])
    await expect(page.locator('[data-fields]')).toContainText(label);
  await page.screenshot({path:info.outputPath('laravel.png')});

  const failed = {uuid:'deadbeef-0000-4444-aaaa-000000000000',name:'Counter increment',at:'2026-12-01 12:00:00'};
  const writes=[];
  await page.route('**/api/laravel/deployment',route=>route.fulfill({json:{checks:[{label:'Schema',value:'1 → 1'}]}}));
  await page.route('**/api/laravel/environment',route=>route.fulfill({json:{settings:[{label:'HTTPS origin',value:'Default'}]}}));
  await page.route('**/api/laravel/failures',route=>route.fulfill({json:{available:true,failed:[failed]}}));
  await page.route('**/api/jobs',route=>{
    if(route.request().method()!=='POST')return route.continue();
    writes.push(route.request().postDataJSON());
    return route.fulfill({status:202,json:{id:'fixture',state:'queued'}});
  });
  await page.goto(origins.application+'/#deployment');
  await expect(page.getByText('1 → 1',{exact:true})).toBeVisible();
  await page.locator('#application-sections').getByText('Environment').click();
  await expect(page.getByRole('button',{name:'Apply origin'})).toBeDisabled();
  await page.locator('#application-sections').getByText('Failed jobs').click();
  await expect(page.getByText(failed.uuid)).toBeVisible();
  await page.getByRole('button',{name:'Retry',exact:true}).click();
  const review=page.getByRole('dialog');
  await expect(review).toContainText('Retry this scheduled job?');
  expect(writes).toEqual([]);
  await expect(review).toContainText(failed.uuid);
  await review.getByRole('button',{name:'Continue',exact:true}).click();
  await expect.poll(()=>writes.length).toBe(1);
  expect(writes[0].action).toBe('retry-tick');
  expect(writes[0].params).toEqual({uuid:failed.uuid,confirm:true});
});

test('Rust Overview shows its map, capacity, FPS and uptime',async({page},info)=>{
  await login(page,'rust');
  await expect(page.locator('[data-fields]')).toContainText('Procedural Map');
  await expect(page.locator('[data-fields]')).toContainText('206 min');
  await expect(page.locator('[data-trends] #fps')).toHaveText('61');
  await page.screenshot({path:info.outputPath('rust.png')});
});

test('server performance history shows gaps and markers and confirms retention changes',async({page},info)=>{
  let days=7;
  const changes=[],reads=[];
  await page.route('**/api/metrics-history*',route=>{
    const request=route.request();
    if(request.method()==='POST'){
      const body=request.postDataJSON();
      changes.push(body);
      days=body.days;
      return route.fulfill({json:{days}});
    }
    const range=new URL(request.url()).searchParams.get('range');
    reads.push(range);
    const step={'1h':60000,'24h':600000,'7d':3600000}[range];
    const start=Date.parse('2026-12-01T13:00:00Z');
    const samples=days?Array.from({length:60},(_,i)=>({
      time:start+i*step, players:i===40?15:i%9, cpu:6+i%4*3+Math.floor(i/9)*6, memory:1048576*(400+i*3)
    })).filter((_,i)=>i<30||i>35):[];
    return route.fulfill({json:{
      samples,markers:days?[[start+15*step,'failure'],[start+32*step,'restart']]:[],
      days,step,start,end:start+60*step
    }});
  });
  await factorio(page);
  const performance=page.locator('.overview-history');
  const range=name=>performance.getByRole('button',{name,exact:true});
  await expect(range('Live')).toHaveAttribute('aria-pressed','true');
  expect(reads).toEqual([]);
  await range('1h').click();
  await expect(performance).toContainText('1-minute peaks');
  await expect(performance.locator('[data-value]').first()).toHaveText('15');
  const chart=performance.locator('svg').first();
  await expect(chart.locator('path:first-child')).toHaveAttribute('d',/^M.*M/);
  await expect(chart.locator('.restart')).toHaveCount(1);
  await expect(chart.locator('.failure')).toHaveCount(1);
  await performance.locator('[data-events] summary').click();
  await expect(performance).toContainText('Restart completed');
  await expect(performance).toContainText('Operation failed or interrupted');
  await performance.screenshot({path:info.outputPath('performance-history.png')});
  await performance.getByText('Readings',{exact:true}).click();
  const table=performance.getByRole('table',{name:'Interval peaks'});
  await expect(table.locator('tbody tr')).toHaveCount(54);
  await expect(table.locator('tbody tr').first()).toContainText('577.0 MiB');
  expect(await page.evaluate(()=>globalThis.document.documentElement.scrollWidth<=globalThis.innerWidth)).toBe(true);
  await performance.getByText('Readings',{exact:true}).click();
  await range('24h').click();
  await expect(performance).toContainText('10-minute peaks');
  await range('7d').click();
  await expect(performance).toContainText('60-minute peaks');
  expect(reads).toEqual(['1h','24h','7d']);
  await performance.getByText('History settings').click();
  await performance.getByLabel('Keep performance history').selectOption('0');
  await performance.screenshot({path:info.outputPath('performance-retention.png')});
  await performance.getByRole('button',{name:'Save retention'}).click();
  const dialog=page.getByRole('dialog',{name:'Change performance history?'});
  await dialog.getByRole('button',{name:'Cancel'}).click();
  expect(changes).toEqual([]);
  await performance.getByRole('button',{name:'Save retention'}).click();
  await dialog.getByRole('button',{name:'Save retention'}).click();
  await expect(performance).toContainText('History is off for this server.');
  expect(changes).toEqual([{days:0,previousDays:7,confirm:true}]);
  await expect(chart).toHaveCount(0);
  await range('Live').click();
  await expect(performance).toContainText('This tab');
  await expect(performance.locator('[data-retention-settings]')).toBeHidden();
});

test('server performance history leaves viewer controls read-only and can retry missing history',async({page})=>{
  await page.route('**/api/session',route=>route.fulfill({json:{username:'Viewer',role:'viewer'}}));
  let reads=0;
  await page.route('**/api/metrics-history*',route=>++reads===1?route.fulfill({status:503,json:{}}):
    route.fulfill({json:{days:1,step:3600000,samples:[],markers:[]}}));
  await page.goto(origins.factorio+scope+'/#overview');
  const history=page.locator('.overview-history');
  const select=history.getByRole('button',{name:'7d',exact:true});
  await select.click();
  await expect(history).toContainText('Performance history unavailable');
  await select.click();
  await expect(history).toContainText('Only 24 hours retained');
  await expect(history).toContainText('No readings in this period');
  await expect(history.locator('[data-retention-settings]')).toBeHidden();
});

test('maintenance window preserves drafts, reviews one exact server, and cancels by scheduled ID',async({page},info)=>{
  const writes=[];
  let pending=null;
  const history=[];
  await page.route('**/api/maintenance',route=>{
    const request=route.request();
    if(request.method()==='POST'){
      const body=request.postDataJSON();
      writes.push(body);
      if(body.operation==='schedule')pending={...body,id:'scheduled-window',label:'Restart',state:'waiting',scheduledBy:'Owner'};
      else if(body.operation==='cancel'&&pending?.id===body.id){
        history.push({...pending,state:'cancelled'});
        pending=null;
      }
      return route.fulfill({json:{accepted:true}});
    }
    return route.fulfill({json:{pending,history,options:{restart:true,players:true,announce:true,backup:true,software:false}}});
  });
  await factorio(page);
  const window=page.locator('[data-maintenance]');
  await window.locator('summary').first().click();
  const time=window.getByLabel('Start time');
  const next=await page.evaluate(()=>{
    const due=new Date(Date.now()+3600000);
    return new Date(+due-due.getTimezoneOffset()*60000).toISOString().slice(0,16);
  });
  await time.fill(next);
  await window.getByLabel('Wait until no players are online').check();
  await window.getByLabel('Create and verify a backup').check();
  await window.getByLabel('Player warning').selectOption('60');
  await window.scrollIntoViewIfNeeded();
  expect(await page.evaluate(()=>globalThis.document.documentElement.scrollWidth<=globalThis.innerWidth)).toBe(true);
  await page.screenshot({path:info.outputPath('window.png')});
  await window.getByRole('button',{name:'Review window'}).click();
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText(await page.locator('#server-name').innerText());
  await expect(dialog).toContainText('wait for zero players');
  await page.keyboard.press('Escape');
  await expect(time).toHaveValue(next);
  expect(writes).toEqual([]);
  await window.getByRole('button',{name:'Review window'}).click();
  await dialog.getByRole('button',{name:'Schedule maintenance',exact:true}).click();
  await expect(window.locator('[data-window-current]')).toContainText('scheduled by Owner');
  expect(writes[0]).toMatchObject({action:'restart',countdown:60,windowMinutes:30,waitEmpty:true,backup:true,confirm:true});
  await window.getByRole('button',{name:'Cancel maintenance'}).click();
  await dialog.getByRole('button',{name:'Cancel window',exact:true}).click();
  await window.getByText('Previous maintenance').click();
  await expect(window.locator('li')).toContainText('cancelled');
  expect(writes[1]).toEqual({operation:'cancel',id:'scheduled-window',confirm:true});
});

test('maintenance window binds an exact software upgrade review before submitting',async({page})=>{
  const writes=[];
  const params={version:'2.1.23',review:'d'.repeat(64),confirm:true};
  const label='Upgrade Factorio 2.0.77 to 2.1.23';
  await page.route('**/api/application-releases',route=>route.fulfill({json:{
    choices:['2.0.76','2.0.77',params.version].map(version=>({kind:'software',version,channel:'stable'}))
  }}));
  await page.route('**/api/maintenance',route=>{
    if(route.request().method()==='GET')return route.fulfill({json:{pending:null,history:[],options:{restart:true,backup:true,software:true}}});
    writes.push(route.request().postDataJSON());
    return route.fulfill({json:{params,label}});
  });
  await factorio(page);
  const window=page.locator('[data-maintenance]');
  await window.locator('summary').first().click();
  await window.locator('[name=action]').selectOption('software-update');
  await expect(window.getByLabel('Target release').locator('option')).toHaveCount(2);
  await window.getByLabel('Target release').selectOption(params.version);
  await expect(window.getByLabel('Create and verify a backup')).toBeHidden();
  await window.getByLabel('Start time').fill(new Date(Date.now()+86400000).toISOString().slice(0,16));
  await window.getByRole('button',{name:'Review window'}).click();
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText(label);
  await expect(dialog).toContainText('verifies a backup');
  expect(writes).toEqual([{operation:'review',action:'software-update',params:{version:params.version}}]);
  await dialog.getByRole('button',{name:'Schedule maintenance',exact:true}).click();
  await expect.poll(()=>writes.length).toEqual(2);
  expect(writes[1]).toMatchObject({operation:'schedule',action:'software-update',params,confirm:true,backup:false,countdown:0,waitEmpty:false});
});
