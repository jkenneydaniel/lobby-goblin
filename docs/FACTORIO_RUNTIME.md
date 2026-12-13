# Factorio runtime software

Factorio supports two installation modes. Existing servers and the default
standalone Compose configuration keep the bundled `2.0.x-fc.N` images. A new
managed server can explicitly choose **Install latest stable once, then select
versions independently**. That selects the separate
`ghcr.io/jkenneydaniel/factorio-server:runtime-fc.2` wrapper image. Its revision
describes the wrapper, not a Factorio release. The host still requires a published,
compatible image and immutable registry digest before provisioning it.

The runtime uses [Wube's free Linux headless distribution](https://factorio.com/download),
which includes Space Age content. It does not require Steam credentials or
SteamCMD. Runtime upgrades do not change the image. Rust keeps its separate
SteamCMD delivery policy and its existing update limitations.

## Installation and restart

The first empty installation resolves the stable channel once. An exact version
can be selected through `FACTORIO_VERSION` for an explicitly prepared standalone
runtime. The entrypoint downloads an exact release, checks its official SHA-256,
rejects unsafe archive paths and links, checks the binary's reported version,
records the complete file inventory, and publishes an installed receipt atomically.
Activation reuses the inventory collected under the exclusive installation
lock. Each offline restart or interrupted activation replay still verifies the
entire release against its receipt before launching the game.
Software lives in `/factorio/runtime/releases/<version>-<archive-sha256>`;
`/factorio/runtime/installed.json` selects the active release. Ordinary restarts
verify and reuse it without querying the release service or requiring network
access. Container replacement preserves the application volume and its release.

Existing saves or an established server identity without a receipt are refused.
The runtime never guesses which version should open an existing world. An
explicitly prepared migration or clone needs `runtime/bootstrap.json`, containing
`version: 1`, `provider: "factorio-headless"`, `softwareVersion` and `sha256` from
the matching release. This is an operator migration, not an automatic conversion
of existing bundled installations. Do not change an existing installation's image
or volume merely to try the new mode.

## Version changes and recovery

Open the server's **Settings → Updates**. The searchable picker lists every
available supported Factorio 2.x Linux headless
release in Wube’s official checksum inventory, with stable/experimental labels and
change-history links. Search by exact version or channel; the installed version
is selected initially and never triggers a change. Typing unrecognized text
cannot submit a software version.

For console cross-play, match the exact version shown by the console. The latest
stable PC release can be newer. Wube’s public latest-release feed does not
currently identify the console branch, so the panel does not guess that alias
or equate it with stable. A console label is shown only when official metadata
provides it and a matching headless checksum exists. Older releases remain
selectable with a warning that newer saves may not load. Historical 1.x releases
are outside this application’s existing 2.x runtime contract.

Confirming a change starts an operation with the `images.change` permission. The controller records the
previous full receipt, stops Factorio cleanly, creates and verifies a complete
backup, writes an exact version/checksum request, and starts the runtime installer.
The game must report the requested version over RCON. A previously stopped server
returns to the stopped state after verification.

The installer stages and verifies software before activating its receipt. Previous
release directories are retained. A failed or interrupted update requires review;
it is never replayed by controller startup. Further mutations are blocked apart
from stopping the server or explicitly recovering the software update. Review an
interrupted operation in Operations before using **Recover software update**.
Recovery restores the recorded backup and the old receipt together, then starts
the old release only if the server had previously been running. Recovery keeps the
displaced data in the backup library. It does not select older software against
a world saved by a newer release. The recorded backup is protected from retention.

Backups and published snapshots record the exact software version and archive
hash. Clones install that version, even when stable has advanced, and receive new
credentials. A missing upstream archive or failed checksum leaves provisioning
stopped with its data retained. General backup restore refuses a mismatched
software release rather than silently converting or downgrading the world.

## Check a version change

The runtime version picker and standalone image upgrade review check the
installed mod ZIP metadata locally. Enabled mods must declare the target
Factorio major and minor version. Required dependencies, enabled optional
dependencies and conflicts are checked against installed versions and the
target version of built-in mods. Missing enabled mods, unsupported inventory
layouts and unreadable metadata block the change. Resolve them in **Mods**
before retrying. The controller repeats the check at install time.

Metadata cannot predict script behavior or whether a particular world will
load. To rehearse a change on a managed runtime server, publish a snapshot,
then [create a stopped copy](FLEET.md#snapshot-library-on-each-host). Confirm
the copy's name and ports, start it once to install the recorded release, and
test the upgrade there. A bundled-image snapshot keeps its original delivery
mode. The source world stays independent.

Administrators can expand **Compare saves and mods** on **Backups** when two
archives are available. Choose the earlier and later archive to see the active
world recorded in each and the added, removed or changed save ZIPs and mod
files. Comparison reads up to 128 MiB per archive and per file, compares
SHA-256 digests and shows the first 100 differences. It excludes server
configuration. Run backup verification separately before relying on a restore.

## Preview and world helpers

World generation, terrain previews, copied-world settings export and saved-map
export use the installed release. The controller verifies software files against
the receipt and copies them into a private helper workspace. A read-only overlay
mount exposes that copy at `/opt/factorio`; the helper's writable mount contains
only private scratch data and copies of its inputs. Helpers have no network and
receive no mount of server data, controller records or credentials. The broker
admits only an overlay inside that same helper workspace. Preview and settings
caches include the exact software identity, so changing versions cannot reuse
results from the previous binary.

World previews show time waiting and rendering separately and identify
cached results. Completed creation jobs report generation and preview time.
Open **Snapshot processing** on Map to see preparation, isolated worker and
validation time for that snapshot. This excludes waiting and delivery to your
browser. Older exports may have no matching timing information.

## Local build and acceptance

From a source checkout or compatible extracted source package:

```sh
python3 -B panel/applications/factorio/images/test_runtime.py
python3 -B panel/applications/factorio/images/test_runtime_install.py
node --test panel/test/factorio-runtime.test.js
node tools/factorio-image.mjs runtime-build
node tools/factorio-image.mjs runtime-test
```

Extracted releases retain the historical `factorio-image/` source path in place
of `panel/applications/factorio/images/`. The build tool resolves either layout. The runtime test
creates uniquely named volumes and containers, publishes no ports, uses no host
bind mounts, and removes its test resources. It checks first installation,
offline recreation, an actual preview, a real stable upgrade, a failed checksum,
and offline recovery of the earlier release with its matching world. The image
workflow runs these checks before a deliberately requested publication. Building
or publishing an image does not deploy or modify an installation.
