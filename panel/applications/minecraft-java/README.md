# Minecraft Java Edition 26.4 preview

This unofficial package hosts one vanilla survival world on a Linux amd64
fleet host. It uses the shared controller for start, stop, restart, logs,
backups and snapshots. It requires its own [launcher image](images/image.json).
Merging this source does not publish the image or install any game software.

## Create and join

1. Confirm that the launcher image is accessible to your host. Allow outbound
   HTTPS for the [official server download](https://www.minecraft.net/en-us/download/server)
   and normal online authentication. Keep inbound game traffic on a trusted
   network. Anyone with an authenticated Java account and network access can
   join. Panel roles and panel TLS do not protect the game port.
2. In **Servers**, choose **Create server** and **Minecraft Java (preview)**.
   Name the server and choose a player limit (1–20). The defaults are 8 players,
   2 CPU cores and 4 GiB of memory, plus the controller's allocation.
3. Review the [Minecraft EULA](https://www.minecraft.net/en-us/eula). Only an
   authorized administrator who agrees can enable the checkbox and proceed.
   The selection is specific to this release. Each new instance, including a
   snapshot clone or retained recovery, requires a new decision.
4. Wait for the game port to report the selected version. On first startup the
   game downloads and generates a world. Check **Logs** for errors. In a Java
   Edition 26.4 client, choose **Multiplayer** and **Direct Connection**, then
   enter the host and allocated TCP port shown on the server card. Internal
   port 25565 is mapped to a host-specific port.

## Keep the world

- Use **Stop** and wait for the server to finish shutting down. Avoid killing
  the process. Restarting uses the same volume. The complete world directory
  under `/data/content/world` includes player data and dimensions.
- For an independent copy, stop the server and publish a snapshot. Backups
  and snapshots allow up to 4,096 files and 64 MiB of uncompressed data,
  including player progress. Verify the copy with the matching image before
  removing a source. Larger worlds can outgrow this preview's archive limits.
  Keep the original volume and arrange a separate stopped-volume backup.
- After server removal, inspect retained storage and recover to an independent,
  stopped server. The source stays intact. A fresh instance can generate a
  world only once, with empty content and a one-use initialization marker.
  Missing or empty `world/level.dat` after initialization blocks reuse, backup
  and recovery. If first startup was interrupted, preserve the volume, inspect
  the logs and recover from a verified copy. Never recreate the marker.
- The launcher keeps game binaries, generated settings, EULA file and logs in
  its container, outside the backed-up data. A clone redownloads the same
  pinned server. This package has no RCON, management API, operator editor,
  world import, mod/plug-in installer, cross-version upgrade or Bedrock support.

## Review and test

The [26.4 release metadata](https://piston-meta.mojang.com/v1/packages/3a6156214e8e872d28b5b9e8a0ec6d668db7508c/26.4.json)
from [Mojang's version manifest](https://piston-meta.mojang.com/mc/game/version_manifest_v2.json)
pins the server HTTPS URL, size (64,185,881 bytes) and published SHA-1.
The launcher verifies the size and digest before execution on every start.
It rejects redirects and never accepts a user-supplied URL or Java arguments.
The image uses digest-pinned Eclipse Temurin 25 and runs as UID 1000, group 0.
A local Java server-list status exchange checks the reported version. It cannot
verify player login, chunk loading or a successful world save.

Run `node tools/application-images.mjs check minecraft-java/server` for source
checks. The image build compiles and runs synthetic Java tests. Disposable
image acceptance uses no network, no mounts and no consent to prove that the
launcher refuses startup. Panel tests use fake engines and synthetic data.
Native qualification still requires a separately authorized host and owner
consent. Verify client login, a changed block after restart, matching player
progress in a clone, and stopped retained recovery before relying on this
preview for a real world.
