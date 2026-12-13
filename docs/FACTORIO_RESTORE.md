# Recover a Factorio world

Open **Backups** on the affected server. Keep a separate copy of important data before maintenance.

1. **Verify** checks the archive and nested world files. It does not run Factorio.
2. **Test load** lets an administrator try the archive's selected save and packaged mods with the installed game runtime. The existing offline export worker runs with networking disabled and a 1 GiB memory limit. Its result is discarded. A failed test can indicate worker limits or mod incompatibility. Passing does not prove that networking, server settings or a production restart will work.
3. **Restore** shows the selected world, current runtime, configuration summary, packaged mods and unpacked size. The review is bound to the archive bytes, current world, running state and runtime identity. Reopen it if any change. ZIPs over 512 MiB and archives without an identifiable active save cannot be restored here.

Allow space for the unpacked archive **and** a separate safety backup. The free-space reading covers the game filesystem. After staging, the controller records its recovery plan, disables live player tracking if enabled, checks for a clean stop and takes the safety backup before swapping saves, configuration and mods. The current management password and server identity stay with the installation. A successful restore starts Factorio even if it was stopped. The controller checks the management connection and active save before reporting success. Re-enable player tracking separately if needed.

## If interrupted

A failed restore attempts to put the previous directories back. If the server was running, rollback also checks that the previous world is ready. If it was stopped, rollback leaves it stopped.

If the controller restarted, inspect the interrupted operation in **Operations** first. After acknowledging the interruption, open **Backups** and choose **Review recovery**. Check the archive and expected restart behavior before confirming. Recovery uses the original directories recorded in the controller state, without replaying the restore. Other server changes remain blocked while recovery is pending.

Preserve the controller's `factorio-restore.json`, the game data including hidden `.panel-restore-*` directories, and the backups together. If the directory identities no longer match, stop and inspect them before making further changes. The controller will not guess which directory to replace. Retained copies consume disk space outside normal ZIP retention. Keep them until the outcome and an independent backup have been verified.
