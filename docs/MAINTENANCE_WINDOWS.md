# Scheduled maintenance

On a server's Overview, administrators can expand **Scheduled maintenance**,
choose a local start time within the next 30 days, select a 15, 30, 60 or
120 minute start window and review the server, action and UTC time before
confirming. Each installation can have one pending window. Choose **Cancel
maintenance** to withdraw it while waiting or during the countdown. Check
**Previous maintenance** for the 30 most recent outcomes and **Operations**
for execution details.

The controller runs the approved policy even after the approving administrator
signs out or loses access. Cancel outstanding windows when transferring
ownership or changing access. The panel requires administrator access to
read, review, schedule or cancel a window, including for managed servers.
A grant to start or restart a server alone does not grant scheduling rights.

## What can run

- **Restart** waits for a ready, running application. A stopped server stays
  stopped. Factorio can take a verified online backup first. Rust's optional
  backup already saves, stops and resumes the game, so this counts as the
  restart. Service applications such as Laravel stop in reverse dependency
  order and can take a verified backup before resuming. If that backup fails
  they still attempt to resume, subject to deployment readiness, and report
  the failure. Archive verification does not prove the application will restore.
- **Upgrade software** is available on runtime-enabled Factorio installations.
  Choose a specific newer version. The controller checks the installed and
  selected release identities and checksums again before installation.
  A changed target fails the job. The normal upgrade flow takes a required
  stopped backup and retains its usual recovery requirements. Image
  replacement, downgrades, shell commands and arbitrary job payloads cannot
  be scheduled here.
- **Game options** can require zero players, enable a one- or five-minute
  countdown, or both. The controller waits for a confirmed empty game
  before claiming a window that requires it. It checks again before
  disruption. A missing player count cannot establish an empty game.
  Warnings at five minutes, one minute and ten seconds use the game's
  announcement channel when included in the selected countdown. A player
  joining during the countdown can prevent the operation. These checks
  do not disable connections.

## Timing and recovery

The controller checks due windows every five seconds. While waiting for a
free operation slot, readiness or an empty game, other work can continue.
The countdown must fit inside the remaining window. A window can expire
without running, including when the controller was offline. Once disruption
begins, backup, installation, restart and recovery can finish after the end
time. An administrator cannot cancel a window after it enters execution.

The controller stores the plan in the installation's configuration repository
(`maintenance-window.json` or its SQLite equivalent). A pending plan is
bound to the application, fleet, instance and container. A durable claim
precedes reservation under the regular controller operation lock. The job
uses a stable request ID and the actor `maintenance window`. The controller
records the approving and cancelling administrators separately. A cancellation
during countdown leaves the reserved job with a failed precondition and the
window marked cancelled.

An interrupted or failed claim never triggers an automatic second attempt.
Review the server, **Operations**, backups and any application recovery
instructions first. Resolve blocked operations, then review and schedule a
new window if still needed. The regular recurring backup schedule remains
separate.
