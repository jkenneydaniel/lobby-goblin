<?php

namespace App;

use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Support\Facades\DB;

final class Tick implements ShouldQueue
{
    public function handle(): void
    {
        DB::table('activity')->where('id', 1)->increment('ticks');
        touch(storage_path('framework/completed'));
    }
}
