# Authoring an application package

Application-specific runtime, image sources, build checks and optional panel
extensions belong in `panel/applications/<id>/`. Add the ID to the explicit
`registry.json`. Shared code and CI do not enumerate application names.

```text
panel/applications/status-page/
  definition.json
  fleet.json
  images.json
  images/
    image.json
    Dockerfile
    server.mjs
    server.test.mjs
    acceptance.mjs
  README.md
```

Status Page is the third production-shaped integration: a real HTTP process with
persistent typed configuration, Docker readiness and shared panel controls. It
has no `index.js`, custom panel JavaScript, presentation file or copied screens.
The HTTP page is application code inside its image, independent of panel UI.
Images are built/tested locally before publication; adding this package does not
publish its image or deploy it on an existing host.

Start with the [small application guide and copyable template](ADDING_AN_APPLICATION.md)
for a working package that needs no custom panel code.

## Choosing a package boundary

| Workload | Start with | What the package supplies |
| --- | --- | --- |
| Single HTTP process | Status Page or the copyable template | Image, health check, ports, typed public settings and a bounded data claim |
| Game with an image-owned lifecycle | [Minecraft Java preview](../panel/applications/minecraft-java/README.md) | Fixed launch policy, TCP health probe, version-specific administrator agreement and required world metadata |
| Game with save or protocol rules | Factorio, Rust or the Arena test package | A managed adapter for readiness, consistent saves, restore and any specialist screens |
| Laravel with a shared lifecycle | [Laravel starter](../panel/applications/laravel/README.md) | Apache, a queue worker and scheduler, SQLite schema, health checks and private instance storage |
| Independently managed roles | The `web-stack` test fixture | Process dependencies, per-role readiness, private configuration, deployment and backup contracts |

The registry loads controllers separately from fleet provisioning. Only a
validated `managed` adapter enters the creation catalogue, broker allowlist and
provisioning image checks. A package selecting a managed profile must have that
adapter. A controller-only fixture can load alongside the games without becoming
a creation option.

For a Laravel-style deployment, keep web, queue and scheduler readiness separate.
Use `panel/test/fixtures/service-app-definition.json` and
`panel/test/application-services.test.js` to exercise startup order, failure and
recovery. Production hosting still needs a reviewed multi-service provider,
private key and database bindings, an inspectable migration step, and a tested
restore of consistent database and uploaded files.

## Fleet display and release discovery

An optional `fleet.json` next to `definition.json` supplies public presentation
hints outside the installed runtime fingerprint. The panel uses its local
package list to display both local and paired servers. The selected host owns
its creation catalogue. Missing hints leave a generic icon and no release
reader or public web link.

```json
{
  "icon": "grid-dots",
  "overview": [{"key": "autosaveMinutes", "label": "Autosave interval (min)", "format": "integer"}],
  "updates": {"view": "versions", "target": "settings/updates"}
}
```

- Choose `server`, `grid-dots` or `shield-check` for the icon. A web application
  may set `webProtocol` to `http` or `https` for its primary TCP port.
- `overview` adds display fields from the existing scoped status response.
  Use the same field descriptors as the shared Overview. The combined list
  accepts up to 16 unique keys. The `health` format displays a boolean
  readiness check. Only expose values available to the server viewer.
- `updates.target` names a declared screen and optionally a subpage. The panel
  appends this fragment to the existing scoped server path.
- Declare `updates` only with a package-local `releases.js` default function
  accepting `{fetcher, software}`. It runs on demand and returns public data.
  Use the Factorio `versions` reader for the shape of stable, experimental and
  verified version choices. Use the Rust `news` reader for announcements.
  Discovery grants no install permissions. Keep provider URLs, validation and
  compatibility rules in the package.
- Games keep player bounds. Set `creation.seed` to `false` for a game without
  generated worlds. Non-game packages omit player limits and seed policy.
  Numeric custom fields must have unique keys outside the instance, port,
  credential and form control names.

## Existing providers

Select `managed-container-v1` for one required web, service, worker or game lifecycle in one
reviewed amd64 image, with TCP/UDP listeners and one data claim. The image owns
its command and must supply a Docker health check. The provider supplies:

- Normal fleet provisioning, digest and image-label admission, scoped Docker
  access, start/stop/restart, bounded readiness polling and logs.
- Typed JSON configuration at a declared file in the data root. Configuration
  requires a definitively stopped process and a matching revision. These are
  public non-secret values; the application can read them through its scoped group as mode 0640.
- Stopped-data ZIP backups, verification and snapshot cloning into a fresh
  instance with fresh controller credentials. Files are bounded to 4096 and
  64 MiB of data, with a separate 65 MiB limit for the complete ZIP including
  headers and UTF-8 filenames. Both limits are checked before reading contents;
  verification and snapshot collection use the same ZIP limit. Metadata traversal
  is capped at 8192 entries and 32 directory levels before file contents are read.
  Links and unsafe paths are rejected. This profile does not offer
  in-place restore or automatically stop processes for a backup.
- A private installation marker pinning the definition revision and content hash.
  Changing a definition cannot silently adopt an existing instance.
- Default overview, settings, logs, backups, operations and accounts screens,
  using the existing shared permission and operation system.

The managed-container profile reuses the service lifecycle factory, typed JSON
configuration, managed host compiler and archive/storage providers. Internal
legacy `game` fields and the primary `gamePort` are retained for fleet/updater
compatibility; non-game creation hides player and world controls.

The profile requires a numeric non-root image UID (1–65535) with group 0. Its
scoped data directory is mode 0770; restored data files are mode 0660. This lets
the application write its own data without adding privileges to storage workers.
Private control/state directories remain outside the application's mount.

For a single game process using `managed-container-v1`, set the service role
to `game`. The image controls startup and readiness, with a five-minute wait
for initial installation. Optional `catalog.creation.terms` declares an ID
formed from the application ID, `@` and catalogue version, an HTTPS URL,
a label and a notice. Creation, clone and retained recovery require a fresh
selection of that ID. The package launcher must also check it before download.

With `storage.privateInstance.requiredFiles`, the mounted root is 0750 and
the writable data root moves to `content/`. The declared files must be present
and nonempty for backup and clone. A private 32-byte `instance.key` and a
one-time initialization marker sit outside that tree. Clones receive fresh keys,
while retained recovery preserves the original key and requires complete storage.
See the [Laravel package](../panel/applications/laravel/README.md) for the exact
recovery contract.

Applications requiring another ownership model, private secret providers, deployment tasks, multiple
services, database-consistent backups, ingress or TLS need a reviewed profile.
They cannot obtain those capabilities by adding arbitrary definition fields.

Factorio and Rust retain their reviewed managed-game adapters for specialized
protocols, save barriers, world formats, mods and maps. Their IDs, data locations,
image defaults and running instances are preserved.

## Image recipes

`images.json` contains version 1 and an `images` array. Each recipe declares:

- `id`, a package-local identifier; `manifest`, the image metadata file; and
  `dockerfile`, its path **inside the generated context**.
- `files`, an explicit array of package-relative `source` and context-relative
  `target` paths. The builder copies only these regular files to a temporary
  directory and removes it even if the build fails. No checkout, private `.env`,
  game data, dependencies or backup directories are sent implicitly.
- `buildArgs`, mapping argument names to image-metadata fields. Base images
  require an immutable digest. Image tag/repository identity lives in image.json.
- `checks`, source checks with a fixed `node`, `node-test` or `python` runner.
- `acceptance`, package-owned native scripts. Local execution requires an exact
  disposable-engine identity; hosted Actions run on their fresh job engine.

Image metadata uses `format: 1`, `repository`, `tag`, `platform` and `baseImage`,
plus application-specific build values. Packages can declare several images,
including Factorio's bundled and runtime delivery variants.

```sh
node tools/application-images.mjs list
node tools/application-images.mjs check status-page/server
node tools/application-images.mjs build status-page/server
LOBBY_DISPOSABLE_ENGINE_ID=<isolated-engine-id> \
  node tools/application-images.mjs acceptance status-page/server
```

The application-image workflow generates its matrix from the same catalogue.
Adding a fourth package needs no workflow edits. Publication remains an explicit
manual action and refuses existing tags. Tags are never overwritten. Rust's
self-contained dependency set has the current `steam-lg.5` recipe, extending the
digest-pinned shared SteamCMD base with Rust-specific libraries and lifecycle;
managed defaults remain pinned to `steam-lg.2` until an explicit future change.
Manual Factorio publication retains migration and backup-recovery acceptance.
Both games bind native acceptance to their recipe's image reference and immutable
local build ID, including Rust's fresh installation and mod checks.

Shared provider recipes can select a registered runtimeProfile. The
software-provider-v1 profile copies only its fixed public core-module closure into
the isolated context. A recipe cannot choose arbitrary shared-source paths or
replace those modules. Application images inherit a pinned provider image and
retain their own lifecycle/configuration sources.

## Historical source bundles

The repository owns image sources inside each package. Release generation still
emits Factorio image sources at `factorio-image/` and Rust image sources at
`panel/games/rust/image/` for historical updaters. Source lookup handles the
canonical package, previous `images/` organization and extracted release layout.
The Factorio root tool is a compatibility entry point into its package.

Complete source archives include the generic image CLI. Historical update ZIPs
retain the old admitted root files and extensions. Frozen v0.2.0 and v0.3.3
validators remain part of the package regression suite. Image source directories
are excluded from management image contexts; the runtime carries providers and
package declarations, not Docker recipes or application binaries.

See the [verification record](verification/application-packages.md) for source,
updater, browser and disposable-container evidence and remaining boundaries.


Managed game creation policies may declare `creation.seed: {min, max}` within
the existing uint32 envelope; omitted policies retain 1–4294967295. The host uses
that range for explicit validation and random generation, and the panel uses the
same catalogue bounds. Snapshot collectors may return a validated `seed` override
alongside optional `software` metadata when an application verifies a legacy
runtime-adjusted identity against the backed-up save. Other manifest identities
and ownership fields cannot be overridden.
