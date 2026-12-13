# Laravel starter

This is a fixed application package for trusted hosts. It serves an editable
welcome page and shows how many scheduled jobs have finished. It uses Laravel
13.46.0, PHP 8.4 and Apache on Linux amd64. Lobby Goblin manages the whole
application as one unit.

## Use it

1. Confirm the [reviewed image](images/image.json) is published and accessible
   to the selected host. Merging source does not publish images.
2. In **Servers**, choose **Create server**, select **Laravel**, name the site
   and review the resource limits. One CPU and memory budget covers all roles.
3. Wait for readiness and open the allocated HTTP endpoint. The welcome page
   is public to anyone who can reach that port. Keep the port on a trusted
   network. Panel login and TLS do not extend to application traffic.
4. Stop the application to edit **Site name** and **Welcome message** in
   **Settings**. Both are public text. Start again to apply the changes.
5. Check **Overview** for combined readiness and individual HTTP/SQLite,
   worker, scheduler and job completion checks. Missing checks on older
   images, stale observations and stopped instances are unavailable.

## Deployment and rollback

Administrators can open **Deployment** to compare the installed image with
the reviewed target. The preview uses the current probe or reads the stopped
database header without opening SQLite in the panel. The first reviewed
upgrade is from `13.46.0-lg.1` to `13.46.0-lg.2`. Both use schema 1.
No migration SQL runs on the source. The panel recognizes the exact earlier
package fingerprint. A changed definition or an unexpected schema requires
operator review.

1. Confirm the target image is available. Stop writes and stop the original
   application. Publish a snapshot in **Servers**. Keep the original volume.
2. In **Library**, create a separate Laravel instance from the verified
   snapshot. The upgrade checks the SQLite header before copying data.
   Startup checks integrity and schema before serving. The new instance has
   independent credentials, a fresh application key and no origin override.
3. Check the page, job count, role checks and files. Stop the copy to set its
   HTTPS origin if needed. Start it again and verify the canonical link before
   pointing the reverse proxy at its allocated HTTP port.
4. For rollback, stop writes and stop the copy. Start the original, verify
   readiness and point traffic back. Preserve the copy for reconciliation.
   Writes since cutover stay on that copy. Cloning back to the older image
   is unsupported.

### Failed jobs

**Deployment → Failed jobs** shows eligible counter increments among the
ten most recent failures. Only the UUID and UTC failure time are shared.
The starter never sends exception text or serialized job bodies to the panel.
After checking that another increment is safe, confirm **Retry** for one row.
The controller checks the current boot and worker, then publishes a
short-lived, single-job request. The worker removes the still-eligible
failure and queues a **new** counter job in one SQLite transaction. It never
deserializes the failed payload. A queued receipt confirms dispatch. Check
job completion separately. If the result is uncertain, inspect the current
failures and counter before trying again. There is no automatic retry.

### Private settings and HTTPS

Stop the current image before using **Deployment → Environment**. Set an
HTTPS origin such as `https://site.example.com` to update Laravel's application
URL and the public page's canonical link. Clear it to remove the override.
Configure DNS, certificates and HTTPS termination on a separate reverse
proxy. Keep the allocated HTTP port private. The panel never contacts the
supplied domain or provisions certificates.

**Rotate instance key** generates a fresh 32-byte key. The panel never
displays the key or accepts arbitrary environment variables. Rotation is
irreversible and invalidates past encrypted values. Use this only with the
starter's unencrypted data. The key and instance-specific origin settings
are excluded from backups and snapshot clones. Retained volume recovery
preserves both.

## Runtime and failure boundaries

- The image builds an empty SQLite database with Artisan migrations and caches
  routes without an instance key. The image contains the reviewed code and
  dependencies. The only web root is `/app/public`.
- A new volume receives a random 32-byte `/data/instance.key` and a single
  `/data/initialize/fresh` marker. PHP consumes that grant before installing
  the empty database via a no-replace link. It checks SQLite integrity, schema
  version and application state before starting the web server or queue.
  A missing database on restart, incomplete initialization, invalid key or
  incompatible schema blocks startup. Preserve the volume for inspection.
  Recover a verified snapshot or create a fresh instance. Never recreate the
  grant or run migrations on the original as a repair.
- The supervisor launches Apache, `queue:work` and the first `schedule:run`.
  Each new minute it starts another scheduler pass if the previous one finished.
  The starter schedules a demonstration job on every pass, including startup.
  The worker timeout is 30 seconds and the database retry interval is 90 seconds.
  This count measures completed jobs, including restarts, not elapsed minutes.
- Health requires HTTP `/up` with a database read, a worker loop within 40
  seconds, and both dispatch and completion within 90 seconds. Old markers
  are cleared at startup. Logs identify the waiting role. A failed child
  stops the group. Restart replaces the worker and web processes together.
- Application files under `/data/content/files`, `settings.json` and
  `database.sqlite` share the stopped backup boundary. Database jobs are
  persistent and can run again in a clone. The starter job has no external
  effects. Only restore trusted data. Limits are 4,096 files, 64 MiB of data
  and 65 MiB for the ZIP. Caches and process heartbeats are disposable.
- Snapshot clones generate a new key. The starter stores no encrypted business
  records or encrypted jobs. Recovery from retained storage preserves the old
  key and data together while issuing new management credentials. Protect the
  original volume like a secret. Keys are excluded from settings, Docker
  environment variables, backups, snapshots and public manifests.

## Package another trusted application

Start from this [definition](definition.json) and [image recipe](images.json).
Use a distinct registered package ID, image repository, version, labels and
controller environment prefix. Keep the image digest and schema version bound
to the application. Follow the [authoring guide](../../../docs/APPLICATION_PACKAGES.md).

Map the reviewed project files to their Laravel paths in the image recipe.
Replace the example routes, migration, scheduled job and settings together.
Lock Composer dependencies and audit them. Keep the framework bootstrap
bindings for the private key, SQLite and local disk. Preserve the worker and
scheduler checks and replace the completion marker with evidence from a safe
job in the new application. Update the database checks in `runtime.php` and
the native assertions for the new schema and public page.

Only use this design when one local database and a shared lifecycle suffice.
An external database, live migrations, encrypted persistent records, non-idempotent
queued work, independent scaling or a public ingress each need a separate
deployment and recovery plan. There is no project upload, Git checkout,
user-supplied shell command or arbitrary image field in the panel.

## Verification

Run `node tools/application-images.mjs check laravel/server` for the isolated
context and locked version checks. The application images CI workflow builds
the image and exercises the real host, broker, private volume, HTTP listener,
worker, scheduler, retry, origin, key rotation, stopped backup, clone and removal on a disposable
engine. The installer transports PHP sources with a `.php.html` suffix for
historical updaters. The build context restores their PHP filenames.
