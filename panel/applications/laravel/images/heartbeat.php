<?php

function heartbeatProblem(): ?string
{
    $now = time();
    foreach (['worker' => 40, 'scheduler' => 90, 'completed' => 90] as $role => $limit) {
        $last = @filemtime(__DIR__.'/storage/framework/'.$role);
        if (!$last || $last > $now || $now - $last > $limit) {
            return $role === 'completed' ? 'job completion' : $role;
        }
    }
    return null;
}
