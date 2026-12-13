<?php

require __DIR__.'/heartbeat.php';
require __DIR__.'/retry.php';

// Read each role even if a peer has failed. Docker limits probe output to 4 KiB.
$context = stream_context_create(['http' => ['timeout' => 1, 'follow_location' => 0]]);
$checks = heartbeatChecks();
$checks['web'] = @file_get_contents('http://127.0.0.1:8080/up', false, $context) === 'ready';
$framework = __DIR__.'/storage/framework/';
$report = [
    'version' => 1,
    'checks' => $checks,
    'boot' => @file_get_contents($framework.'boot'),
    'receipt' => json_decode((string) @file_get_contents($framework.'retry'), true),
    'failures' => null,
];
try {
    // No request bodies, exception strings, commands or serialized jobs are
    // exported. Only the fixed starter task is eligible for a fresh attempt.
    $database = __DIR__.'/instance/content/database.sqlite';
    if (is_file($database) && !is_link($database)) {
        $db = new PDO('sqlite:'.$database, options: [
            PDO::SQLITE_ATTR_OPEN_FLAGS => PDO::SQLITE_OPEN_READONLY,
            PDO::ATTR_TIMEOUT => 0,
        ]);
        $report['schema'] = $db->query('PRAGMA user_version')->fetchColumn();
        $report['failures'] = starterFailures($db);
    }
} catch (Throwable) {
    // SQLite may be busy. Suppress retry controls until the next observation.
}
echo json_encode($report, JSON_THROW_ON_ERROR);
exit(in_array(false, $checks, true) ? 1 : 0);
