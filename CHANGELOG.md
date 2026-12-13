# Changelog

## 0.3.47-alpha — 2026-12-13

- Server pages share navigation and live overviews. Updates and account access are easier to review. (#209)
- The Servers page prioritizes visible rows and flags issues for administrators. Overview adds performance history for the last hour, day and week. Administrators can shorten retention or turn it off. (#210)
- Factorio can compare archives, test a saved world offline and recover an interrupted restore. Upgrade checks flag incompatible mods. (#210)
- Administrators can schedule maintenance with readiness checks and optional countdowns. Rust adds plugin checks and reviewed map or blueprint wipes with a verified backup. (#210)
- The Laravel starter image `13.46.0-lg.2` adds role health checks, failed counter job retries, key rotation and an HTTPS origin. Upgrade through a stopped snapshot clone and retain the original for rollback. (#210)
- Minecraft Java `26.4-lg.1` is a vanilla preview for Linux amd64. Each installation requires explicit EULA acceptance. Stopped backups are limited to 64 MiB. (#210)

## 0.3.46-alpha — 2026-12-12

- Factorio shares overlapping dashboard and player refreshes. New images use one RCON connection per sample. Previous images retain single-command support.
- Bundled Factorio 2.0.77-fc.4 and runtime-fc.2 reduce startup file checks. Runtime activation verifies each release once under the installation lock. Save behavior and the bundled game version are unchanged.
- Servers and snapshots load independently and retain read-only information during host outages. (#204, #207)
- The application catalogue includes a managed Laravel starter with SQLite, a scheduler and a queue worker. (#205, #206)

## 0.3.45-alpha — 2026-11-19

- Hosts uses a desktop table and stacked mobile cards with connection filters, search, and shortcuts to each host’s servers. (#199)
- When a host blocks server creation, the row explains why and opens the relevant memory settings, connection details, or update controls. (#199)
- Hosts shows whole-host CPU samples with their age and flags stale readings. Unavailable hosts show when the panel last reached them during the current controller run. (#199)

## 0.3.44-alpha — 2026-11-19

- The Servers page groups servers by host. Each row puts Open and Copy address within reach, and status filters show how many servers match. (#197)
- Fleet and Administration links sit in a desktop sidebar and a mobile menu. (#197)

## 0.3.43-alpha — 2026-11-17

- Backups puts saved archives up front, with compact filters and expandable health details. Settings uses a responsive grid and narrower desktop inputs. (#194)
- Long lists show one page at a time. Search still covers all loaded records, active operations and recovery items stay visible, and audit history fetches each page on demand. (#194)
- Management updates reuse the enrolled recovery volume when Docker recreates its anchor container. The updater checks the anchor and volume against the enrolled fleet and Docker engine before resuming a saved update. (#195)

## 0.3.42-alpha — 2026-11-17

- Operations keeps active jobs and recovery alerts current and loads completed history when the page opens or refreshes. (#191)
- Administrators can edit CPU and memory limits for managed servers from the Servers page. Stop the server before lowering its memory limit. (#192)
- Factorio's automatic map previews run in the background without holding up server operations. Enabled automatic refreshes run at least 15 minutes apart. (#192)

## 0.3.41-alpha — 2026-11-16

- Create Server submits directly to the selected host. Provisioning checks capacity and snapshot compatibility before allocating resources. (#188)
- Interrupted automatic Factorio map refreshes stay in history while Stop and Backup remain available after restart. A failed SSH setup stays reviewable without blocking local server creation or management updates. (#188)
- Delegated actions use each shipped application's explicit permission policy. The release retains the existing upgrade, recovery, JSON, and SQLite paths. (#189)

## 0.3.40-alpha — 2026-11-13

- Coordinated management updates remove their stopped storage helpers after completion or rollback. After installing this release, reviewing a future update also clears matching helpers left by earlier updates with confirmed outcomes. Recovery snapshots and volumes are preserved. (#187)

## 0.3.39-alpha — 2026-11-09

Milestone: **Understand loaded server availability**.

- See a compact availability summary beside the loaded server result count and counts in the existing status options. Search, application and host narrow the summary; choosing a status keeps the alternatives visible.
- Counts use the existing status classifier and authorized session records. Observations are the most recently received, and unavailable hosts may leave the loaded inventory incomplete, including hosts without cached records.
- Assigned-server accounts retain their minimal inventory without availability counts or host-health disclosure. Filtering adds no requests, polling, mutations or persistence changes; existing result counts, permissions and keyboard behavior remain intact.

This milestone includes LOB-58 (#184), with bundled release preparation and actual artifact, runtime and updater qualification tracked by LOB-59. Counts are loaded observations, not live verification. Acceptance uses synthetic fixtures; no separate security audit or deployment acceptance is claimed. Game images, provider pins and stored account, server and updater formats are unchanged. Publishing this alpha does not update installations or running servers.

## 0.3.38-alpha — 2026-11-07

Milestone: **Find installed mods before reviewing changes**.

- In Installed, find a mod or plugin by its displayed name or ID with a trimmed, case-insensitive literal search. Combine it with All, Enabled, Disabled, Modified locally or Added manually to locate the intended item before reviewing a change.
- See matching and loaded counts, distinct empty and no-match states, and Clear filters. Results keep their received order. Browse search, Updates and change modes stay separate.
- Filtering makes no additional request or mod change. Download installed inventory still includes the complete successfully loaded list in received order, even when only some items match the filters. Existing permissions, account privacy, busy controls, reviews and confirmations remain intact.

These are loaded file observations, not live verification or proof of runtime loading or plugin compatibility. Finding an item does not install, enable or update it. Acceptance uses synthetic fixtures; native compatibility and deployment acceptance are not claimed.

This milestone includes LOB-56, with combined qualification and release preparation tracked by LOB-57. Publishing this alpha does not update installations or running servers.

## 0.3.37-alpha — 2026-11-07

Milestone: **Understand backup evidence before recovery**.

- In Factorio and Rust backup lists, expand Integrity check details to see the recorded check time and a valid SHA-256 from an explicitly successful recorded check. Failed checks use a fixed failure message; missing, legacy or invalid details remain explicitly unknown or unavailable. Raw verifier errors and unrelated metadata are not added to the disclosure.
- Read labelled backup-health observations from the existing response: loaded archive count and size, latest successful integrity check, last recorded backup-attempt state and finish time, reported next schedule and observed free backup storage. Valid zero values stay visible; missing or malformed values remain unknown. Existing alerts and verified/latest-backup observations are preserved.
- These presentations add no request, job or automatic verification. Existing filters, keyboard disclosure, scoped actions, role/busy/confirmation controls and schedule/cleanup drafts remain in their established flows. Explicit Verify remains a separate existing action.

These are recorded observations. Archive integrity does not prove game-load recovery, reported free storage is not a fresh capacity check, and a reported schedule does not guarantee execution. Existing escaped alerts can include historical backend job messages; this milestone does not broadly sanitize or change that alert policy.

This bundle includes LOB-53 (#175) and LOB-54 (#176), with combined qualification and release preparation tracked by LOB-55. Game images, software-provider pins and world, storage, account and updater formats are unchanged. Publishing this alpha does not update installations or running servers. Acceptance uses synthetic fixtures; native recovery and deployment acceptance are not claimed.

## 0.3.36-alpha — 2026-11-06

Milestone: **Share the installed mod inventory**.

- On Installed, choose Download installed inventory to save the complete loaded mod or plugin list as one local JSON report, including empty inventories and disabled, manual or modified entries in received order. Export makes no additional inventory request, job, provider download or automatic upload.
- Share only game, inventory scope, reported scope version, item IDs/titles/reported versions, enabled/managed/modified flags and available valid received SHA-256 digests. Unknown versions and digests remain null; account, configuration, paths, URLs and server identity are excluded.
- Export follows the accepted current Installed response and its request, tab, scope, mount and session ownership. Pending or failed loads cannot export retained stale data, and old disposed mounts cannot disable a replacement mount's valid report. Existing permissions, account privacy, mutation modes, review and busy/recovery restrictions remain intact.
- Disposable management-update acceptance captures bounded private-safe Docker operation metadata from the original profile-selected host or broker, preserving original failure and no-retry behavior. Production error redaction is unchanged; this diagnostic improvement does not establish or fix the original hosted Docker failure cause.

Reports describe loaded file observations, not live runtime loading/compilation or compatibility. Factorio built-ins are outside this mod-ZIP inventory; Rust's reported scope version is its inventory/framework scope, not its Steam build. This is not a modpack, import, backup or restore report.

This bundle includes LOB-49 (#166) and fixture diagnostics LOB-51 (#168), with combined qualification and release preparation tracked by LOB-50. Game images, software-provider pins and world, storage, account and update formats are unchanged. Publishing this alpha does not update installations or running servers. Feature acceptance uses synthetic fixtures; native plugin and deployment acceptance are not claimed.

## 0.3.35-alpha — 2026-11-06

Milestone: **Find files inside saved snapshots**.

- In View contents, expand Files and integrity hashes to find a file by a trimmed, case-insensitive literal relative-name fragment. Search covers the full received manifest before the existing 200-row display cap, so a matching file beyond the first 200 entries can be inspected in the panel.
- Read distinct shown/matching/loaded counts, cap guidance and empty/no-match states. Clear file search and Escape clear only the file query, independently of library filters. Local edits make no requests, jobs, mutations or downloads; Download manifest still exports the complete unfiltered manifest.
- Keep the native disclosure, query, focus/caret and composition usable through ordinary same-detail repaint. A different inspection, close, removal or disposal resets the file query. Existing scoped inspection, roles, stale/error/offline/busy fences and clone/delete contracts are preserved.

The query matches loaded file names only, not hashes, sizes, file contents or a global filesystem. Finding a path does not verify its contents or establish restore suitability.

This milestone includes LOB-47 (#162), with combined qualification and release preparation tracked by LOB-48. Game images, software-provider pins and world, storage, account and update formats are unchanged. Publishing this alpha does not update installations or running servers. Acceptance evidence uses synthetic fixtures; native file/restore and deployment acceptance are not claimed.

## 0.3.34-alpha — 2026-11-06

Milestone: **Find the right saved backup archive**.

- Find a loaded archive by a trimmed, case-insensitive literal name fragment, combined with the existing All, Integrity verified, Verification failed or Not verified state. Returned archive order and existing verification-label meanings are preserved.
- See matching/loaded counts and distinct empty/no-match states while whole-list health warnings stay visible. Clear filters resets name and state and focuses search; Escape clears only name. Local filtering makes no requests, jobs, downloads or mutations.
- Keep schedule and cleanup drafts, reviews and pending saves intact during local filtering. Filters, focused input and caret survive archive refresh within the same mounted workflow and reset on disposal. Exact scoped Verify/Download/optional Restore identities, permissions, busy guards and confirmations remain unchanged.

Filtering covers only the loaded archive list and existing verification observations. Finding a match does not verify an archive or establish restore suitability.

This milestone includes LOB-45 (#158), with combined qualification and release preparation tracked by LOB-46. Game images, software-provider pins and world, storage, account and update formats are unchanged. Publishing this alpha does not update installations or running servers. Acceptance evidence uses synthetic fixtures; native archive/restore and deployment acceptance are not claimed.

## 0.3.33-alpha — 2026-11-06

Milestone: **Rank fleet servers by sampled usage**.

- Choose **Sampled CPU, high to low** or **Sampled memory, high to low** in the existing Sort servers selector. Order uses raw received CPU percentages or container-memory bytes, rather than configured limits or formatted labels; CPU can exceed 100% because 100% represents one core.
- Keep valid zero ahead of unavailable values, with deterministic name and scoped-identity ties. Ordering shares the display's host, server and running-state eligibility rules, so masked retained samples do not rank as available; CPU and memory validity remain independent.
- Combine sampled order with existing search, application, host and status filters in Cards or Table. Existing scoped links, actions and restrictions remain intact; Clear filters keeps sort/view, and choices retain their existing session refresh/navigation behavior. Assigned accounts keep minimal cards and existing host/name ordering without resource choices or readouts.

Sorting uses already loaded data without extra reads or mutations. Values remain the most recently received samples, without a freshness timestamp or simultaneous measurement guarantee. This adds no monitoring, sampling, capacity-pressure inference or refresh-timing guarantee.

This milestone includes LOB-43 (#154), with combined qualification and release preparation tracked by LOB-44. Game images, software-provider pins and world, storage, account and update formats are unchanged. Publishing this alpha does not update installations or running servers. Acceptance evidence uses synthetic fixtures; native game and deployment acceptance are not claimed.

## 0.3.32-alpha — 2026-11-06

Milestone: **Find retained operation outcomes**.

- Find loaded operations across the shared game, application and fleet Operations view with trimmed, case-insensitive literal text over public actions, actors, source labels, messages, current phases and IDs.
- Combine text with the existing Show operations selector: All operations, Needs review, In progress, Succeeded, Failed or Interrupted. Matching/loaded counts use the actual snapshot, including retained active/review records beyond 500; unavailable-source warnings stay visible even with no matches.
- Clear filters resets text and Show while keeping the selected host and focusing search. Escape clears only text. Filtering uses the cached snapshot without extra reads or mutations; refresh preserves query, selection and same-host expansion, while host changes clear stale rows, counts and expansion.

Search covers loaded retained records: the latest 500 plus retained in-progress and needs-review operations. It does not search all historical operations or private payloads. Existing role visibility, scoped recovery requests, confirmations and original outcomes are preserved.

This milestone includes LOB-41 (#150), with combined qualification and release preparation tracked by LOB-42. Game images, software-provider pins and world, storage, account and update formats are unchanged. Publishing this alpha does not update installations or running servers. Acceptance evidence uses synthetic loopback fixtures; native game and deployment acceptance are not claimed.

## 0.3.31-alpha — 2026-11-06

Milestone: **Compare sampled resource usage across the fleet**.

- Compare optional CPU and container-memory samples already received through existing status responses in Cards and Table. Keep sampled usage distinct from the labelled configured CPU and memory limits.
- Read CPU on a per-core basis: 100% means one core, so multicore usage can exceed 100%. Valid zero CPU and memory samples remain visible; missing or invalid values show as unavailable independently.
- Hide retained samples for offline, unavailable, removed or non-running servers. Administrators and viewers retain their existing scopes and action restrictions; assigned accounts retain minimal Cards without resource readouts.

Resource presentation makes no additional queries or mutations. Values are the most recently received samples, without a freshness timestamp or simultaneous fleet sampling guarantee.

This milestone includes LOB-39 (#146). Game images, software-provider pins and world, storage, account and update formats are unchanged. Publishing this alpha does not update installations or running servers. Acceptance evidence uses synthetic UI fixtures; native game/runtime sampling, OS clipboard and assistive-technology acceptance are not claimed.

## 0.3.30-alpha — 2026-11-05

Milestone: **Compare and organize the fleet inventory**.

- Find loaded servers in name A–Z or Z–A order, or keep the familiar host order. Sorting combines with existing search and application, host and status filters.
- Switch between Cards and a compact Table to compare application, host, status, connection address and configured CPU/memory limits. Game player counts remain distinct from application rows; configured limits are not live utilization.
- Keep the chosen view and order through refresh and navigation. The table retains horizontal reading position and keyboard region focus during background updates; signing out resets the choices.

Administrators and viewers retain the existing scoped links, address copying and action restrictions in either view. Assigned accounts retain their minimal cards. Presentation controls make no additional server requests or changes.

This combined milestone includes sorting (LOB-36, #141) and Table view (LOB-37, #142). Game images, software-provider pins and world, storage, account and update formats are unchanged. Publishing this alpha does not update installations or running servers. Native assistive-technology and OS clipboard acceptance are not claimed.

## 0.3.29-alpha — 2026-11-05

Milestone: **Find and share relevant application logs**.

- Search the recent log output already loaded for Factorio, Rust and managed applications. Use literal, case-insensitive line matching, matched/total counts and clear/no-match states without fetching additional history or submitting console commands.
- Explicitly copy exactly the shown full or filtered excerpt. Announce success only after the clipboard write succeeds, keep visible selectable text with manual-copy guidance when access is unavailable, and never upload logs.
- Preserve the search through refresh and same-server navigation. Clear output with screen/session disposal, suppress stale copy feedback, and retain existing log bounds, text rendering and account/server permissions.

Game images, software-provider pins and storage/update formats are unchanged. Publishing this alpha does not update installations or running game servers. Minecraft remains fixture-only and unregistered. The intermittent fleet reload browser failure remains separately recorded; no speculative maintenance repair is included.

## 0.3.28-alpha — 2026-11-05

Milestone: **Compare and choose a Factorio seed**.

- Keep one completed map preview beside the current candidate while trying other seeds or settings. Clearly label the current and kept previews, compare their seed/settings and explicitly replace or remove the reference.
- Use the kept seed and complete terrain/gameplay settings in the creation draft after confirmation. Preserve the world name, leave switching unchecked, rebuild the controls and reuse draft autosave and Review/Create. Choosing a preview does not create or switch a world.
- Retain the full configuration even when gameplay settings share the same terrain preview identity. Keep the reference in this editor session only, clear it on navigation/session disposal, and preserve the previous reference if capture fails.

Existing preview authorization and resource bounds, management permissions, game images/provider pins and storage/update formats are unchanged. Publishing this alpha does not update installations or running game servers. Minecraft remains fixture-only and unregistered. Separate browser-interceptor maintenance is not presented as repaired.

## 0.3.27-alpha — 2026-11-05

Milestone: **Plan and adjust memory across hosts**.

- Compare configured memory budgets, allocations and available-to-allocate memory across local and paired hosts. Deliberately refresh capacity and distinguish unknown or offline values from usable headroom; these figures are not live RAM usage.
- Select a host in Host settings, review its allocation breakdown and adjust its budget through the existing administrator checks. Viewers stay read-only and assigned-server accounts gain no host-settings access.
- Keep drafts and revisions separate for each host. Prevent late responses from replacing a different host's settings, and require inspection/reload after revision conflicts or uncertain saves. Existing servers retain their limits and stay running.

Game images, software-provider pins, runtime definitions and storage/update formats are unchanged. Publishing this alpha does not update installed hosts or game servers. Minecraft remains fixture-only and unregistered. Separate browser-interceptor maintenance is not presented as repaired.

## 0.3.26-alpha — 2026-11-05

Milestone: **Open and manage hosted applications from the fleet**.

- Open an existing Status Page application's public HTTP endpoint directly from its authorized fleet card, with a separate management action and exact address copying.
- Show registered application names and service-appropriate cards without game-only player counts. Preserve local, remote and assigned-server scope and existing game behavior.
- Use explicit reviewed HTTP presentation metadata and validated host/port destinations, with no automatic request, proxy or embedded application. Open a separate tab without an opener or referrer.
- Keep panel sign-in cookies separate: suppress the public-opening action when an application shares the panel hostname, explain the separate-hostname requirement, and retain management and copying. Public HTTP access is separate from panel sign-in and is not encrypted.
- Preserve offline-host action restrictions and existing runtime definition fingerprints, image/provider pins and storage/update formats.

Publishing this alpha does not update installed hosts or game servers. Minecraft remains fixture-only and unregistered. The separate browser-interceptor maintenance investigation is not presented as a repaired product issue.

## 0.3.25-alpha — 2026-11-05

Milestone: **Find and confidently reuse saved snapshots**.

- Find saved states by title, source server, application or host. Combine application and host filters, see matching counts, and order snapshots by newest, oldest or title.
- Keep library choices and typing intact during refresh/navigation. Clearly identify last-known snapshots when a host is unavailable and retain existing action restrictions.
- Distinguish starting-snapshot choices by source and saved date, then review the selected title, source, date and host before creating an independent server through the existing setup checks.
- Preserve host-scoped selection when snapshot IDs repeat, and prevent cancelled catalog responses from refilling a later creation dialog.

Game images, software-provider pins and storage/update formats are unchanged. Publishing this alpha does not update installed hosts or game servers. Minecraft remains fixture-only and unregistered.

## 0.3.24-alpha — 2026-11-04

Milestone: **Find and share fleet servers**.

- Find fleet servers by their displayed status, combined with name, application
  and host filters. Follow status changes during refresh while retaining the
  selected filter, including when it has no current matches.
- Copy the exact connection address and port from local, remote and assigned
  server cards, with keyboard and narrow-screen support. Keep the address
  selectable with manual-copy guidance when browser clipboard access fails.
- Preserve assigned-server scope and the existing minimal view without extra
  host/status reads. Keep game images, software-provider pins and storage/update
  formats unchanged. Publication does not update installed hosts or game servers.

## 0.3.23-alpha — 2026-11-04

- Find fleet servers by name, application, host or connection address, with
  combined application/host filters, matching counts and clear controls.
- Keep search choices across navigation, and preserve typing composition, caret
  and scrolling during background refreshes. Assigned accounts search only their
  existing server list.
- Keep the Factorio software version picker available during routine status
  refreshes without replacing a selection that is already ready.
- Add a checked workload support matrix and offline Java qualification fixtures.
  Minecraft hosting, Bedrock and mod/Add-On installation remain planned.
- Keep game images, software-provider pins and storage/update formats unchanged.
  Publishing this release does not update installed hosts or game servers.

## 0.3.22-alpha — 2026-11-03

- Disable Overview actions until controller status is available, including after a disconnection.
- Preserve backup schedule choices and in-progress numeric settings drafts during refreshes.
- Retain cleanup review drafts and reject stale confirmations after configuration changes.
- Require Rust player-limit and autosave settings before submitting a job.
- Repair SteamCMD bootstrap with the pinned official native64 client and select the qualified preparation worker.
- Validate the same frozen worker artifact across classic and multi-platform Docker image stores while preserving ownership, private mounts, resource reservations and startup/cleanup fencing.
- Keep existing game-image defaults and management/world formats; supported management upgrades still require retained preparation workers to be settled first.

## 0.3.21-alpha — 2026-10-30

- Export Factorio map snapshots in one isolated offline process, preserving the
  saved mod selection and collecting before the first simulation update. Keep
  the previous map when the worker fails or its completion receipt is missing.
- Bound nearest-chunk selection and rejected-object bookkeeping, and reuse
  prototype colors while preserving per-entity bounds, recipes and enemy priority.
- Deliver compact, cached gzip snapshots with revision checks and a legacy JSON
  fallback. Keep pins, players and status independent of the static map payload.
- Raise Factorio map coverage to 4,096 explored chunks and 160,000 objects. Raise
  the raw export allowance to 48 MiB while retaining the one-GiB worker budget.
- Preserve map format v1, updater/archive and state contracts, game images and
  software-provider pins. Publication does not deploy installations or change
  running servers or existing worlds.

## 0.3.20-alpha — 2026-10-29

- Cache the static map layer and group distant resources and buildings for faster
  overview rendering. Preserve exact inspection and individual enemies, rails
  and oversized objects.
- Reuse unchanged map snapshots and keep the renderer during pin edits. Reduce
  map/status and player polling, and pause those requests in hidden tabs.
- Give manual map refresh a shared, persistent two-minute cooldown. Default new
  automatic-export settings to 15 minutes and preserve existing preferences.
- Preserve map export limits and format, updater/archive and state contracts,
  application images, software-provider pins and existing worlds. Publishing
  does not deploy installations or change running servers.

## 0.3.19-alpha — 2026-10-28

- Replace Retained storage with Server storage: browse registered server volumes
  across hosts, filter by host or storage status, search and view deleted history.
- Put Recover, Delete data and View details on retained entries. Run the existing
  safety check inside the chosen action, show progress and preserve form edits
  and keyboard focus during refreshes. Keep offline inventory clearly marked.
- Avoid treating a successful inspection as a failure when its fresh review
  arrives before the operation list reports completion. Keep confirmation
  available without repeating the inspection.
- Preserve storage ownership and confirmation guards, updater compatibility,
  release formats, game images and existing worlds. Publication does not deploy
  or change running installations.

## 0.3.18-alpha — 2026-10-28

- Show a self-contained goblin maintenance screen during panel activation, with
  automatic reconnection, reduced-motion support and help for longer waits.
  Preserve API/operator responses and safely return expired server sessions to
  the main sign-in page without following arbitrary redirect destinations.
- Keep recovery references saved on the host and tucked under Update details.
  Explain pre-activation restore and forward recovery after activation, without
  requiring users to write down an update ID or changing recovery safeguards.
- Offer searchable selection across the official supported Factorio 2.x headless
  catalogue, including historical releases needed for console version matching.
  Keep the installed version selected, support keyboard/mobile use, reject
  unlisted search text and warn before choosing an older release.
- Share checksum-inventory validation between discovery and controller selection.
  Normalize reported Factorio versions for comparisons and installed labels,
  including running-server RCON responses with build information.
- Preserve bundled-image choices, game images, software-provider pins, updater
  protocols and storage contracts. Publishing does not deploy installations,
  restart running servers or change existing worlds.

## 0.3.17-alpha — 2026-10-28

- Give automatic image-migration attempts unique operation IDs while preserving
  their migration correlation. Offer a guarded repair path for known legacy
  duplicate migration records without discarding history or replaying changes.
- Recognize the verified Docker Desktop proxy socket used by existing Windows
  installations. Retain ownership, engine-identity and management-mount checks,
  and continue rejecting arbitrary custom socket paths.
- Require durable evidence from the owning job before background worker cleanup.
  Keep unknown workers and interrupted operations available for inspection.
- Reject duplicate operation IDs before storage writes or reserved side effects,
  including related JSON and SQLite document writes. Keep legacy reads available
  for inspection and explicit repair.
- Show safe, actionable operation errors and keep bounded private diagnostic
  evidence, including original and cleanup failures. Keep Docker and broker
  transport details private and serialize concurrent diagnostic appends.
- Preserve updater/archive protocols, state contracts, pinned software providers
  and application images. Publishing does not deploy installations, restart
  servers or modify worlds.

## 0.3.16-alpha — 2026-10-28

- Simplify Updates to one installed version, one status and the relevant update
  action. Keep settings, help and technical details collapsed; show the host
  picker only when multiple hosts are connected.
- Keep game release browsing optional beside a direct link to server update
  controls. Preserve update confirmation, interrupted-update recovery and remote
  host scoping without changing updater protocols or application storage.
- Keep expanded details and unsaved settings during polling, preserve stale-save
  protection, and offer retry for temporary failures. Show newer releases over
  completed update history and avoid offering older releases to newer hosts.

## 0.3.15-alpha — 2026-10-28

- Support coordinated panel updates on Windows, macOS and Linux using private
  Docker-owned recovery storage, independent of native paths and host ownership.
- Support recognized legacy raw-socket fleets and agents without converting their
  registry, migrating game images or changing application containers and worlds.
  Retain original directory-mode operator recovery and add local named-pipe/Unix
  operator enrollment and recovery for older installations.
- Keep later installer/Fleet starts on the checked runtime and preserve interrupted
  update guards and metadata recovery. Older versions need one initial host-side
  upgrade to obtain the portable updater.
- Fix declared RCON commands in legacy Factorio preview helpers so the official
  runtime no longer needs the local map-preview compatibility patch.

## 0.3.14-alpha — 2026-10-28

- Restore administrator-driven management updates in the panel using the existing
  coordinated updater. Review a verified immutable release, confirm installation,
  reconnect and inspect the durable result for local or paired remote hosts.
- Run a narrowly scoped detached coordinator so replacing the broker, panel and
  controllers cannot interrupt their own update. Preserve private operator records,
  metadata recovery, forward-only committed recovery and the CLI fallback.
- Preserve installer files, historical updater archives and application containers,
  storage and worlds. Older installations need one host-side upgrade to enable
  the new broker capability. Publication does not deploy any installation.

## 0.3.13-alpha — 2026-10-27

- Add public curl/wget host-agent setup commands pinned to the panel release.
  Validate downloaded source before running the existing installer; keep Docker
  installation explicit and retain extracted-release and Windows setup support.
- Add administrator-only retained storage inspection, confirmed permanent deletion
  and recovery into an independent stopped server with fresh management credentials.
  Preserve original volumes and shared snapshots unless explicitly deleted.
- Preserve Factorio worlds, mods and presets, and Rust player progress, frameworks,
  exact software records and private cache permissions during recovery. Refuse
  interrupted changes, incomplete copies and unsafe metadata or storage links.
- Keep registry, snapshot and historical updater formats compatible. Publishing
  does not deploy installations or modify running servers or existing worlds.

## 0.3.12-alpha — 2026-10-27

- Let administrators enable management release checks and choose the stable or
  preview channel from Updates. Persist preferences across restarts and preserve
  existing host configuration as the initial default.
- Fix Rust seed overflow in new server creation and snapshot-before-removal.
  Verify legacy clamped seeds against the backed-up world, record the effective
  seed for independent copies, and continue rejecting unrelated mismatches.
- Preserve useful storage-worker errors for failed snapshots and removals. Allow
  isolated workers to read private game-owned backups within their existing
  mounts. Failed requested snapshots still block destructive removal.
- Speed up Factorio map drawing and selection with viewport indexing and a lazy
  terrain atlas. Preserve large modded objects and existing export limits; this
  does not change gameplay performance or expand the exported area.
- Add saved automatic map-refresh controls with separate permissions and bounded
  intervals. Keep the existing after-save refresh behavior as the default.
- Add safe draft-world cancellation, including protection against delayed preview
  callbacks recreating a discarded draft. Keep editing available after refusal.
- Preserve historical updater/archive formats and existing game image defaults.
  Publishing does not deploy installations, retry removals, restart servers or
  modify existing worlds.

## 0.3.11-alpha — 2026-10-27

- Add exact software-provider contracts, receipts and recovery records, with a
  shared digest-pinned SteamCMD base and isolated preparation workers.
- Offer new managed Rust installations with verified, pinned Steam builds and
  separate software/world storage. Preserve existing installation defaults;
  existing servers are not adopted or converted automatically.
- Support reviewed Rust software updates independently of game images, including
  Carbon/Oxide compilation validation and matching software/world/mod-data
  recovery. Preserve prior exact software caches and retain newer data privately.
- Protect managed plugin/configuration storage and keep executable-mod, framework,
  software and lifecycle permissions separate. Read protocol metadata from
  verified pristine files before startup without executing game code.
- Add a focused Rust Software screen for initial preparation, exact-build review,
  progress and inspected recovery. Handle expired reviews, interrupted checks,
  limited account permissions and session expiry without replaying operations.
- Check host/resources and snapshot installation compatibility before creation.
  Preserve disabled installation selections and discard stale check results.
- Include a minimal copyable application package and guide using the existing
  container provider, without custom panel code or a new generator framework.
- Preserve historical updater/archive formats, Factorio's official headless
  installer and existing game image defaults. Valheim and new ARM64 game support
  remain deferred. Publishing does not deploy or modify servers or worlds.

## 0.3.10-alpha — 2026-10-26

- Fix sign-in after session expiry inside a local or remote server view. Authenticate centrally, refresh server permissions and resume the current screen.
- Return newly unassigned accounts to their accessible server list. Preserve central login protections and avoid replaying server operations.
- Preserve historical updater formats and game image defaults. Publishing does not change existing installations, servers or worlds.

## 0.3.9-alpha.1 — 2026-10-26

- Verify published application images through each package's runtime provider, including Status Page's image revision, non-root user and health checks. Keep Factorio/Rust migration checks specialized to those games.
- Supersedes the incomplete 0.3.9-alpha draft; published image and Git tags remain immutable.

## 0.3.9-alpha — 2026-10-26

- Application packages own image recipes, runtime sources and checks. Shared image tooling and CI discover registered packages.
- Added a reusable single-container provider with shared lifecycle, health, JSON settings and stopped-data snapshots; Status Page proves a third package without panel code.
- Bound backup traversal before content reads and allow ZIP metadata separately from the 64 MiB data budget; exact-limit backups can be verified, published and cloned.
- Restore historical Factorio image-description commands and migration/recovery acceptance; native checks select the exact recipe build.
- Preserved historical updater layouts and existing game defaults. No deployments or existing-world migrations.

## 0.3.8-alpha — 2026-10-24

- Restore fleet update discovery with management release notes and host update
  guidance. Select Factorio image versions from the published catalogue.
- Remove deleted servers from the active list while retaining their storage for
  recovery. Inspect, verify, clone and delete shared snapshots from the panel.
- Add an opt-in Factorio runtime image that installs verified headless releases
  into persistent server storage. Keep bundled images as the compatible default;
  restarts and container replacements retain the exact installed version.
- Add explicit software upgrades with pre-update backups, version verification,
  durable recovery records and paired restoration of software and server data.
  Preserve the previous release and protect the recovery backup from cleanup.
- Use receipt-verified, read-only software copies for preview and world helpers,
  with private scratch mounts and exact-version cache identities. Runtime
  snapshots and clones retain their software version and archive checksum.
- Add independent runtime-image publication and require the published runtime
  before packaging release downloads. Publishing does not deploy installations,
  upgrade running applications or modify existing worlds.

## 0.3.7-alpha — 2026-10-24

- Package Factorio and Rust as registered application definitions with reusable
  screens, runtime profiles and native HTML extensions for specialized tools.
  Preserve installation identities, existing URLs and historical updater formats.
- Share navigation, sessions, accounts, status, operation progress, backups and
  confirmations across server and host panels, with desktop/mobile regressions
  and required static quality checks.
- Add explicit per-server delegated access, package-owned Factorio map and Rust
  framework/plugin permissions, and separate executable-mod and image grants.
  Keep existing administrator/read-only accounts and revoke changed sessions.
- Match download authorization to Factorio's historical world-download default;
  backup-download permission cannot access worlds by omitting the download kind.
- Preserve package-owned saved-setup cleanup during fleet account deletion,
  including atomic account/related-record deletion on transactional storage.
- Add bounded private audit history, correlated operation outcomes and recovery
  review. Retain interrupted work and refuse uncertain retries without replaying
  actions from history. Audit publication failures remain visible for review.
- Isolate Docker-host authority behind a local broker for new managed hosts,
  with scoped credentials, resource limits, revocation and owned-resource checks.
  Keep existing direct-socket installations compatible; conversion is review-only.
- Move Factorio helper work into private controller storage, verify nested input
  and output identities, and safely retire owned interrupted helpers.
- Add an explicit local management update command for broker-managed installs:
  engine-bound plans, metadata snapshots, held startup, pre-activation rollback,
  forward recovery after commitment and restart-safe runtime receipts. Management
  network reconnection waits for operator activation.
- Add compatible storage repositories and optional, reviewed transactional storage
  migration, export and offline recovery. Existing JSON storage stays authoritative
  until an operator explicitly selects the new backend.
- Preserve unresolved standalone-update history and required world restoration.
  Repair terminal audit publication for updates, host setup and agent updates.
  Cleanup failures no longer roll back a committed Rust framework change.
- Exercise extensibility with synthetic game and multi-service application
  fixtures. Production non-game Docker providers remain future work.
- Reuse the existing published Factorio and Rust images. Publishing this release
  does not upgrade installations, replace game containers or modify worlds.

## 0.3.6-alpha — 2026-10-22

- Add persistent panel-to-agent connections on a configurable dedicated port
  (24443 by default), with pairing-pinned TLS identities, concurrent transfers,
  heartbeats and reconnection. Support public, private and VPN addresses while
  preserving existing HTTPS pairings and reviewed installation files.
- Support public IPs and hostnames for hosted panel HTTPS with automatically
  renewing Let’s Encrypt certificates, using short-lived certificates for IPs.
- Add remote game hosts with manual agent installation/code pairing or reviewed
  SSH installation, scoped server controls and host selection during creation.
- Show agent/panel version alignment and offer administrator-confirmed agent
  updates with health checks and recovery, without replacing game containers.
- Add live Factorio Mod Portal and uMod libraries with Browse, Installed and
  Updates, administrator review, pinned downloads, dependency checks and recovery.
- Offer explicit automatic save/stop/apply/start for mod changes. Rust also offers
  running plugin load/reload/unload through Oxide or Carbon; Factorio requires a
  restart. Existing manual framework/upload tools remain available.
- Resume a previously running game after a failed mod preparation when the
  administrator chose automatic restart; preserve failed-job and recovery details.
- Authenticate paired-panel POST requests before buffering upload or JSON bodies
  on legacy HTTPS agents and hosted panels as well as persistent agents.

## 0.3.5-alpha — 2026-10-22

- Organize both game images under `images/`, supporting launchers under `scripts/`, and fleet templates under `deploy/fleet/`. Simplify the documentation while preserving historical release paths and compatibility with existing updaters.
- Add guided local and hosted installation, explicit prepare/start controls, and first-administrator onboarding without adopting existing servers or worlds.
- Automatically remove completed update workers and safely retire stopped, owned fleet helpers and completed migration originals. Failed update logs are retained with recovery records; running servers and data volumes are excluded.
- Publish one versioned, multi-platform GHCR image for the panel, controllers and setup tools. Setup pulls it; new release installations verify and pin its registry digest instead of building it on the host.
- Add Rust Carbon and Oxide / uMod installation, framework recovery, C# plugin installation/enable/disable/reload/removal and JSON configuration editing. Changes require a stopped server and preserve world and plugin data.
- Introduce the mod-capable Rust bootstrap `steam-lg.2` and complete modded backups, including loader files, plugin data and offline recovery copies. Existing first-party games are not automatically restarted to adopt this optional capability.
- Keep managed Carbon at its reviewed framework checksum by disabling its boot-time framework and hook self-updates; preserve other Carbon settings and require reviewed framework updates.

## 0.3.4-alpha — 2026-10-21

- Build a first-party vanilla Rust image from a pinned Node/Debian base and
  checksum-verified SteamCMD. Reuse installed Rust binaries and saved map identity;
  refuse silent game downloads over existing worlds with missing binaries.
- Automatically migrate supported older Factorio and Rust images when the new
  controller starts. Verify a backup, require a clean stop, pin the replacement
  by registry digest and preserve storage, settings, ports, limits and the prior
  running/stopped preference. Keep original container configuration and a protected
  backup, with a durable journal for interrupted migrations. Remove a verified
  standalone original without deleting data to avoid duplicate Compose services.
- Use first-party images for new servers and Factorio image updates. Remove
  third-party image choices; recognize historical images only for migration.
- Wait for Rust’s completed-startup health proof before reporting readiness or
  saving. WebRCON can respond while the world is still initializing. Preserve
  strict save-and-quit evidence for graceful shutdown.
- Advance the Factorio wrapper to 2.0.77-fc.3 without changing the game version.
  Preserve the restored WebRCON regressions, locked dependency checks and earlier
  standalone Rust recovery documentation.

## 0.3.3-alpha — 2026-10-21

- Add Host settings with the memory budget, allocated and remaining capacity,
  Docker memory capacity and a per-server game/controller allocation breakdown.
  Explain that allocations are limits rather than current RAM use.
- Let administrators change the budget without restarting games or the manager.
  Persist settings across restarts, protect concurrent edits, reject budgets below
  existing allocations and preserve at least 2 GiB of Docker headroom. Read-only
  accounts can view allocations; administrator and CSRF checks protect changes.
- Include stopped and incomplete servers in allocations, exclude removed servers,
  and show the 1 GiB controller allowance for each server. Improve creation errors
  with the required memory, remaining capacity and Host settings guidance.
- Add persistence, concurrency, validation and authorization regressions plus a
  disposable UI preview. Preserve the streaming and world retry fixes in 0.3.2.

## 0.3.2-alpha — 2026-10-21

- Let backup downloads outlive the generic proxy timeout at both web and host
  manager layers. Bound idle reads, respect client backpressure, cancel upstream
  requests when clients disconnect, and visibly fail interrupted transfers.
- Watch the relocated Factorio image validator in both image CI path filters.
- Keep interrupted first-world generation retryable with the same settings and
  password. Generate into a temporary save and publish without overwriting
  existing saves. Established identities with missing saves still require repair.
  This image-source fix awaits a separately published and adopted Factorio image;
  the existing fleet image digest is unchanged.
- Make fleet regression fixtures await operation completion and final persistence
  and exercise the real asynchronous child-controller handoff under delay.
- Retain the session-loading and sign-in-flash fixes from 0.3.1-alpha.

## 0.3.1-alpha — 2026-10-20

- Avoid briefly displaying sign-in when opening a server or returning to the
  host manager. Keep authentication and server controls hidden until the shared
  session check finishes, with an accessible loading message. Apply the same
  behavior to Factorio, Rust and standalone panels.
- Preserve sign-in and invitation registration when signed out or when a session
  request fails. Add delayed-session regression coverage and repair the isolated
  Factorio preview asset list.

## 0.3.0-alpha — 2026-10-20

- Keep explicit world generation disabled after provisioning. A fresh Factorio
  boot creates its first identity; imported, cloned and switched saves never
  trigger generation of a competing default world.

- Add an opt-in, separate single-host manager with Factorio/Rust server creation,
  resource limits, automatic port allocation, one login, scoped game controls,
  isolated named volumes and private bridges. Existing standalone deployments
  remain unchanged. Recover network attachments after manager recreation.
- Add a shared, verified snapshot library. Clone saved worlds into fresh storage
  with fresh credentials; exclude configuration and access lists. Preserve Rust
  map identity and player progress. Server removal saves/stops cleanly and retains
  its data volume and snapshots. Disable standalone updaters in managed mode.

- Rename the panel and repository to Lobby Goblin. Refresh both game interfaces,
  setup guides, image metadata and release tooling. Keep historical update
  assets, repository settings and Factorio image labels readable for upgrades.

- Add an isolated Rust module with WebRCON status/players, lifecycle jobs, logs,
  stopped-server settings and streamed identity backups with verification,
  downloads and scheduling. Ship a prepare-only standalone installation template
  with separate credentials, storage markers and container ownership checks.
  Keep Factorio the default and disable Factorio update jobs in Rust installs.

- Extract a shared web/controller core and a built-in Factorio module. Retain
  existing installation configuration, routes, state formats and backup layouts.
  Keep Factorio commands, worlds, maps, setup and update compatibility in the
  game module. Include nested runtime sources in release/image checks.

## 0.2.6-alpha — 2026-10-19

- Include saved enemy units alongside spawners and worms on the map. Preserve
  enemies when the object cap is full, prioritizing bases over unit swarms;
  render visible red markers above other objects and support enemy inspection.
  Existing snapshots need a fresh export to include units.

- Avoid repeated ownership scans of overlapping Factorio data directories while
  retaining checks for every file and custom data path. Prepare image revision
  `2.0.77-fc.2`; installed image selections remain unchanged.
- Cache seed/version metadata for 30 seconds, refreshing after process/world
  changes and operations. Keep player and playtime queries live.
- Give background map exports lower CPU priority under contention, without a
  hard CPU quota. Add an isolated, generated-world benchmark and record results
  and rejected candidates in `docs/PERFORMANCE.md`.

## 0.2.5-alpha — 2026-10-17

- Speed up world-creation previews by matching Factorio preview threading to the
  existing one-CPU worker limit. Keep the full 1024-pixel image and map coverage.
- Start the first draft preview immediately and show completed renders sooner;
  retain the slider debounce and slower polling while previews are queued.

## 0.2.4-alpha — 2026-10-17

- Fail setup before creating private data if the image lacks a valid CA bundle
  or working Docker/Compose/Buildx clients. Test the actual release ZIP against
  the built image, first-time preparation and a rerun that preserves private data.
- Gate installer asset attachment on the same fresh-registry, restricted-build
  and packaged-setup smoke checks used in CI.

- Include the Docker CLI's trusted CA certificate bundle in the panel image so
  detached update builds can authenticate to Docker Hub from a fresh client.
- Retain bounded, redacted Docker failure diagnostics in update records and worker
  logs, with distinct certificate, timeout and output-limit errors. Exercise a
  real restricted-container registry request and build in CI.

## 0.2.3-alpha — 2026-10-17

- Add an administrator-only Check for updates action that bypasses the six-hour
  cache, with a one-minute request limit and visible checking state. Reveal the
  panel update review action when release detection changes on the open page.
- Refresh the controller release check during panel review so a stale controller
  cache cannot block a newly detected release.

## 0.2.2-alpha — 2026-10-16

- Add an independently built x86-64 Factorio image from pinned Debian and the
  checksum-verified official headless download, with first-party startup/RCON
  tools. Keep existing worlds, settings, identity and mod selections intact.
- Support Factorio Tools and Lobby Goblin images in the panel, including
  reviewed same-version source changes and separate image revisions. Validate
  compatibility before replacement and pin the downloaded image digest.
- Verify both image sources with read-only amd64/digest preflight checks and
  recognize the actual RCON version response after replacement.
- Add isolated runtime tests and an explicit build/test/publication workflow;
  keep current installation defaults and running servers unchanged.

- Add configurable backup cleanup windows, exact deletion reviews and optional
  daily retention. Exclude manual/pre-change archives by default; protect newest
  copies, verified recovery archives and required update backups. Keep cleanup
  under the server operation lock without issuing game or Docker commands.

- Add guided, read-only diagnostics for the panel/controller, Docker, game state,
  host architecture, storage access and free space, with next steps and a
  support report that excludes credentials, raw logs and private configuration.
- Save world drafts to each administrator account, including unfinished JSON
  and invalid input. Resume from the world library after reloading or signing in.
- Save up to 20 private custom presets. Loading keeps the current world name
  and seed; resumed drafts and presets never preselect switching the game.
- Detect conflicting saves from another tab and offer a downloadable draft copy.

## 0.2.1-alpha — 2026-10-16

- Combine the v0.2.0-alpha setup, interface, onboarding and updater work with
  the controller improvements that were previously only installed locally.
- Reduce idle controller CPU by caching saved-map metadata until the snapshot
  file changes, including lightweight map-status requests. Automatic refresh
  after completed saves remains enabled.
- Preserve the local controller image override outside Git and use LF line
  endings for the executable Mac setup shortcut.

## 0.2.0-alpha — 2026-10-16

- Guided Windows and Mac/Linux host launchers, a Finder shortcut, read-only
  prerequisite checks, explicit startup and save-import/recovery choices.
- Explicit amd64 game/worker selection on ARM64 hosts; panel services remain
  native. Temporary workers reuse the installed game image ID when available.
- Host setup/troubleshooting guide and platform matrix distinguishing emulated
  game support from native panel builds and actual host validation.
- Simulated host-launcher coverage and a Mac/Linux/Windows CI matrix.
- Whole-panel charcoal/forest styling, amber actions, official outline icons,
  responsive navigation and consistent forms across every management page.
- Dedicated Play style / Customize / Review world creation, grouped resources,
  retained drafts during navigation, revealed validation errors, creation feedback,
  searchable/filtered worlds and actual generated-preview thumbnails.
- Resumable first-run browser onboarding after owner registration, server-side
  readiness/first-save checks, connection guidance and persisted completion.
- Automatic public GitHub release notifications for administrators, preview/stable
  channels and offline mode. No unattended updates.
- Administrator-triggered in-panel updates: staged/checksummed panel releases,
  a detached Compose worker, persistent progress, source/config/state recovery,
  and separately selected Factorio patch upgrades with explicit save recovery.
- Release installer metadata and local source baselines; modified installations,
  unsupported migrations and mount/port changes block automatic replacement.

## 0.1.0-alpha

Initial public alpha source release.

- Docker-packaged game, browser panel and internal controller.
- Private administrator/viewer registration and account management.
- Server controls, player administration, settings and sanitized logs.
- World library, save import/download, configurable generation and live previews.
- Full backup verification, schedules, restore and failed-load recovery.
- Automatically refreshed saved-map overview and shared pins.
- Optional live player positions with per-world achievement warning and backup.
- Portable environment configuration, Docker-only first-run setup and recovery.
- Allowlisted source packaging and GitHub test/build automation.

Targets Factorio 2.0.77 and trusted LAN use. See README for alpha limitations.
The alpha source is not automatically deployed to existing installations.
