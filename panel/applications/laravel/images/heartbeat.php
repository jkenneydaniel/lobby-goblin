<?php

// The controller receives only these observations, never the marker files.
function heartbeatChecks(): array
{
    $now = time();
    $checks = [];
    foreach (['worker' => 40, 'scheduler' => 90, 'completed' => 90] as $role => $limit) {
        $last = @filemtime(__DIR__.'/storage/framework/'.$role);
        $checks[$role] = $last && $last <= $now && $now - $last <= $limit;
    }
    return $checks;
}

function heartbeatProblem(): ?string
{
    foreach (heartbeatChecks() as $role => $ready) {
        if (!$ready) {
            return $role === 'completed' ? 'job completion' : $role;
        }
    }
    return null;
}
