<?php

use Illuminate\Foundation\Application;
use Illuminate\Foundation\Bootstrap\LoadConfiguration;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Support\Facades\Queue;
use App\Tick;

$app = Application::configure(basePath: dirname(__DIR__))
    ->withRouting(web: __DIR__.'/../routes/web.php')
    ->withMiddleware()
    ->withExceptions()
    ->withSchedule(function (Schedule $schedule) {
        $schedule->call(function () {
            Queue::push(new Tick());
            touch(storage_path('framework/scheduler'));
        })->everyMinute();
    })
    ->create();

// The image builds its empty schema before it has any instance credentials.
$app->afterBootstrapping(LoadConfiguration::class, function ($app) {
    $building = PHP_SAPI === 'cli' && getenv('BUILD_SCHEMA') === '1';
    $root = dirname(__DIR__).'/instance';
    if (!$building) {
        $key = file_get_contents($root.'/instance.key');
        if (strlen($key) !== 32) {
            throw new RuntimeException('Missing application key.');
        }
        $app['config']->set('app.key', 'base64:'.base64_encode($key));
        $app['config']->set('database.connections.sqlite.database', $root.'/content/database.sqlite');
        $app['config']->set('filesystems.disks.local.root', $root.'/content/files');
    }
    $app['config']->set([
        'app.debug' => false,
        'database.connections.sqlite.busy_timeout' => 5000,
        'session.driver' => 'array',
        'cache.default' => 'file',
        'logging.default' => 'null',
    ]);
});
$app->booted(function () {
    Queue::looping(fn () => touch(storage_path('framework/worker')));
});
return $app;
