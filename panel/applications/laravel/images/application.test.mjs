import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  applicationImages,
  imageContext,
} from '../../../core/application-image-build.js';
import {selectedApplication} from '../../index.js';

test('the reviewed Laravel image locks the framework, schema and public root', async () => {
  const root = fileURLToPath(new URL('../../../../', import.meta.url));
  const recipe = (await applicationImages(root)).find(
    (item) => item.key === 'laravel/server',
  );
  const app = selectedApplication('laravel');
  assert.equal(recipe.image, app.imagePolicy.defaultImage);
  await imageContext(recipe, async (context) => {
    const read = (file) => fs.readFile(path.join(context, file), 'utf8');
    const lock = JSON.parse(await read('composer.lock'));
    const framework = lock.packages.find((p) => p.name === 'laravel/framework');
    assert.equal(framework.version, 'v' + app.managed.catalog.version);
    assert.equal(
      JSON.parse(await read('composer.json')).require['laravel/framework'],
      app.managed.catalog.version,
    );
    assert.deepEqual(await fs.readdir(path.join(context, 'public')), [
      'index.php',
    ]);
    assert.match(await read('Dockerfile'), /DocumentRoot \/app\/public/);
    assert.doesNotMatch(
      await read('runtime.php'),
      /migrate|composer install|artisan serve/,
    );
    assert.deepEqual(app.managed.execCommands, []);
    assert.deepEqual(app.managed.gameEnvironment({}), {});
  });
});
