import {defineConfig, test} from '@playwright/test';

export const scope = '/hosts/' + 'a'.repeat(32) + '/servers/' + 'b'.repeat(32);
// These loopback listeners stay below Linux's default ephemeral port range.
// Each project has its own processes, accounts, drafts and operation history.
const projects = {desktop: 31730, mobile: 31740};
const fixtures = {
  factorio: ['ui-preview.js', 'UI_PREVIEW_PORT', 1, scope + '/', {
    UI_SERVER_SCOPE: scope, UI_CREATE_TEST: '1', UI_ONBOARDING_TEST: '1',
  }],
  rust: ['rust-ui-preview.js', 'RUST_UI_PORT', 2],
  fleet: ['fleet-ui-preview.js', 'UI_PREVIEW_PORT', 3],
  recovery: ['rust-ui-preview.js', 'RUST_UI_PORT', 4, '/', {UI_RECOVERY_TEST: '1'}],
  arena: ['arena-ui-preview.js', 'ARENA_UI_PORT', 6],
  application: ['service-app-ui-preview.js', 'APPLICATION_UI_PORT', 7],
  modLibrary: ['mod-library-preview.mjs', 'MOD_LIBRARY_UI_PORT', 8, '/servers/' + 'a'.repeat(32) + '/'],
};
const loopback = port => 'http://127.0.0.1:' + port;

// Resolve at test time. A worker index can be reused for a different project.
export const origins = {};
for (const [name, [,, offset]] of Object.entries(fixtures)) {
  Object.defineProperty(origins, name, {
    enumerable: true,
    get: () => loopback(projects[test.info().project.name] + offset),
  });
}

const quote = (value) => "'" + value.replaceAll("'", "'\\''") + "'";
const server = (file, url, env) => ({
  command: quote(process.execPath) + ' ../' + file,
  url,
  env: {
    ...env,
    DOCKER_SOCKET: '/nonexistent/lobby-goblin-browser-tests.sock',
  },
  reuseExistingServer: false,
  timeout: 30_000,
  gracefulShutdown: {signal: 'SIGTERM', timeout: 5000},
});

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.js',
  fullyParallel: false,
  workers: 2,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 30_000,
  outputDir: '../../../output/playwright/results',
  reporter: [
    ['list'],
    [
      'html',
      {outputFolder: '../../../output/playwright/report', open: 'never'},
    ],
  ],
  use: {
    browserName: 'chromium',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    serviceWorkers: 'block',
  },
  projects: [
    {name: 'desktop', workers: 1, use: {viewport: {width: 1440, height: 1000}}},
    {
      name: 'mobile',
      workers: 1,
      use: {
        viewport: {width: 390, height: 844},
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: Object.values(projects).flatMap(base =>
    Object.values(fixtures).map(([file, key, offset, path = '/', env]) => {
      const port = base + offset;
      return server(file, loopback(port) + path, {...env, [key]: String(port)});
    }),
  ),
});
