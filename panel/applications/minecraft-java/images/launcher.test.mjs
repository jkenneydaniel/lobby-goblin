import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const read = (name) => readFile(new URL(name, import.meta.url), 'utf8');

test('published launcher and reviewed vanilla release stay in sync', async () => {
  const app = JSON.parse(await read('../definition.json'));
  const {catalog, environment, ports, imagePolicy} =
    app.services[0].configuration;
  const metadata = JSON.parse(await read('image.json'));
  const dockerfile = await read('Dockerfile');
  const source = await read('Launcher.java').catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return read('Launcher.java.html');
  });
  assert.equal(
    imagePolicy.defaultImage,
    metadata.repository + ':' + metadata.tag,
  );
  assert.match(
    metadata.baseImage,
    /^eclipse-temurin:25-jre-noble@sha256:[0-9a-f]{64}$/,
  );
  assert.match(
    dockerfile,
    /FROM eclipse-temurin:25-jdk-noble@sha256:[0-9a-f]{64} AS build/,
  );
  assert.ok(
    dockerfile.includes(
      'io.lobby-goblin.compatibility="' + catalog.version + '"',
    ),
  );
  assert.ok(source.includes('String VERSION = "' + catalog.version + '"'));
  assert.equal(catalog.creation.terms.id, app.id + '@' + catalog.version);
  assert.deepEqual(environment.server, {
    ACCEPTED_TERMS: [{field: 'acceptedTerms'}],
    MAX_PLAYERS: [{field: 'maxPlayers'}],
  });
  assert.deepEqual(ports, [
    {key: 'gamePort', containerPort: 25565, protocol: 'tcp', offset: 0},
  ]);
  assert.match(dockerfile, /USER 1000:0\nEXPOSE 25565\/tcp/);
  assert.match(
    dockerfile,
    /Launcher; exec java [^"]+-jar server.jar --universe \/data\/content --nogui/,
  );
  assert.doesNotMatch(
    dockerfile,
    /(?:curl|wget|ADD |ACCEPTED_TERMS|eula=true)/,
  );
  assert.match(
    source,
    /checkTerms\(System.getenv\("ACCEPTED_TERMS"\)\);[\s\S]+install\(Path.of\("server.jar"\)\);[\s\S]+eula=true/,
  );
  assert.match(
    source,
    /String SHA1 = "61082a6d523bb729ae1e775a0c3c74bdee576c27"/,
  );
  assert.match(source, /long BYTES = 64185881;/);
});
