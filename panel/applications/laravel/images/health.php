<?php

// /up exercises HTTP and SQLite. Separately require a live worker loop,
// a successful scheduler dispatch and end-to-end job completion.
require __DIR__.'/heartbeat.php';
if (heartbeatProblem() !== null) {
    exit(1);
}
$context = stream_context_create(['http' => ['timeout' => 1, 'follow_location' => 0]]);
exit(@file_get_contents('http://127.0.0.1:8080/up', false, $context) === 'ready' ? 0 : 1);
