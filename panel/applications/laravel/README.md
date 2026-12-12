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
5. For a recovery point, stop the application and publish a snapshot.
   Clone it to an independent instance on the same image. Check the page,
   job count and application files before retiring any original instance.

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
worker, scheduler, settings, stopped backup, clone and removal on a disposable
engine. The installer transports PHP sources with a `.php.html` suffix for
historical updaters. The build context restores their PHP filenames.
