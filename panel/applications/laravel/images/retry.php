<?php

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use App\Tick;

// The starter has one counter job with no external effects. Never run queue:retry
// on serialized data copied from a backup, or log the body of a failed job.
function starterFailures(PDO $db): array
{
    $query = $db->prepare("SELECT uuid, failed_at FROM
        (SELECT id, uuid, failed_at, connection, queue, payload FROM failed_jobs ORDER BY id DESC LIMIT 10)
        WHERE connection = 'database' AND queue = 'default'
        AND length(uuid) = 36 AND length(failed_at) = 19
        AND CASE WHEN length(payload) < 65536 THEN
            CASE WHEN json_valid(payload) THEN json_extract(payload, '$.displayName') END
        END = ?
        ORDER BY id DESC LIMIT 10");
    $query->execute([Tick::class]);
    return $query->fetchAll(PDO::FETCH_ASSOC);
}

function processStarterRetry(): void
{
    static $consumed = null;
    $path = __DIR__.'/instance/retry.json';
    if (!is_file($path)) {
        return;
    }
    $framework = __DIR__.'/storage/framework/';
    $request = json_decode((string) @file_get_contents($path), true);
    $nonce = $request['nonce'] ?? '';
    if (!is_string($nonce) || !preg_match('/^[a-f0-9]{32}$/D', $nonce) || $nonce === $consumed
        || !is_int($request['expires'] ?? null) || $request['expires'] < time() || $request['expires'] > time() + 12
        || !is_string($request['boot'] ?? null) || $request['boot'] !== @file_get_contents($framework.'boot')
        || !is_string($request['uuid'] ?? null) || DB::transactionLevel() !== 0) {
        return;
    }
    $consumed = $nonce;
    $state = 'uncertain';
    try {
        // Both writes use the same SQLite transaction. The original failure
        // must still be present and eligible before dispatching a new Tick.
        $state = DB::transaction(function () use ($request) {
            $uuid = $request['uuid'];
            $rows = starterFailures(DB::connection()->getPdo());
            if ($request['expires'] < time() || !in_array($uuid, array_column($rows, 'uuid'), true)
                || DB::table('failed_jobs')->where('uuid', $uuid)->delete() !== 1) {
                return 'unavailable';
            }
            Queue::connection('database')->push(new Tick());
            return 'queued';
        });
    } catch (Throwable) {
        // The controller retains the operation reference for inspection.
    }
    $file = $framework.'retry';
    if (file_put_contents($file.'.tmp', json_encode(compact('nonce', 'state'))) !== false) {
        rename($file.'.tmp', $file);
    }
}
