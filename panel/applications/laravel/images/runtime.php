<?php

// PID 1. Never load PHP or shell instructions from the data volume.
chdir(__DIR__);
require __DIR__.'/heartbeat.php';
umask(0007);
$stop = false;
pcntl_async_signals(true);
foreach ([SIGTERM, SIGINT] as $signal) {
    pcntl_signal($signal, function () use (&$stop) { $stop = true; });
}

function prepare(): void
{
    if (filesize('instance/instance.key') !== 32) {
        throw new RuntimeException();
    }
    $settings = json_decode(file_get_contents('instance/content/settings.json'), true, flags: JSON_THROW_ON_ERROR);
    if (!is_string($settings['title'] ?? null) || !is_string($settings['message'] ?? null)) {
        throw new RuntimeException();
    }
    $file = 'instance/content/database.sqlite';
    $fresh = 'instance/initialize/fresh';
    if (is_file($fresh)) {
        // Consume the grant before writing. Interrupted copies are never
        // installed or retried over user data. No runtime migration command.
        if (file_exists($file) || file_exists($fresh.'.started') || !rename($fresh, $fresh.'.started')
            || !copy('database/database.sqlite', $fresh.'.sqlite')
            || !link($fresh.'.sqlite', $file)
            || !unlink($fresh.'.sqlite') || !unlink($fresh.'.started')) {
            throw new RuntimeException();
        }
    }
    if (!is_file($file) || is_link($file) || file_exists($fresh.'.started')) {
        throw new RuntimeException();
    }
    $db = new PDO('sqlite:'.$file);
    if ($db->query('PRAGMA quick_check')->fetchColumn() !== 'ok'
        || $db->query('PRAGMA user_version')->fetchColumn() !== 1
        || $db->query('SELECT ticks FROM activity WHERE id=1')->fetchColumn() === false) {
        throw new RuntimeException();
    }
    if (file_put_contents('storage/framework/boot', bin2hex(random_bytes(16))) !== 32) {
        throw new RuntimeException();
    }
    foreach (['scheduler', 'worker', 'completed', 'retry'] as $role) {
        $marker = 'storage/framework/'.$role;
        if (file_exists($marker) && !unlink($marker)) {
            throw new RuntimeException();
        }
    }
}

function launch(array $args)
{
    $process = proc_open($args, [
        ['file', '/dev/null', 'r'],
        ['file', '/dev/null', 'w'],
        ['file', '/dev/null', 'w'],
    ], $pipes);
    if (!$process) {
        throw new RuntimeException();
    }
    return $process;
}

$children = [];
$failure = 'storage validation';
$result = 0;
try {
    prepare();
    $failure = 'web';
    $children['web'] = launch(['apache2', '-DFOREGROUND', '-f', '/app/apache.conf']);
    $failure = 'worker';
    $children['worker'] = launch(['php', 'artisan', 'queue:work', '--sleep=1', '--timeout=30', '--tries=1', '--no-interaction']);
    $minute = null;
    echo "Laravel web and worker started. Waiting for scheduled work.\n";
    $lastProblem = null;
    while (!$stop) {
        foreach ($children as $role => $child) {
            $state = proc_get_status($child);
            if (!$state['running']) {
                proc_close($child);
                unset($children[$role]);
                if ($role !== 'scheduler' || $state['exitcode'] !== 0) {
                    $failure = $role;
                    throw new RuntimeException();
                }
            }
        }
        $now = intdiv(time(), 60);
        if ($minute !== $now && !isset($children['scheduler'])) {
            $minute = $now;
            $failure = 'scheduler';
            $children['scheduler'] = launch(['php', 'artisan', 'schedule:run', '--no-interaction']);
        }
        clearstatcache();
        $problem = heartbeatProblem();
        if ($problem !== $lastProblem) {
            echo $problem ? "Waiting for Laravel $problem.\n" : "Laravel scheduled work completed.\n";
            $lastProblem = $problem;
        }
        usleep(250000);
    }
} catch (Throwable) {
    fwrite(STDERR, "Laravel $failure failed. Stopping the application.\n");
    $result = 1;
} finally {
    foreach ($children as $child) {
        proc_terminate($child);
    }
    foreach ($children as $child) {
        proc_close($child);
    }
}
exit($result);
