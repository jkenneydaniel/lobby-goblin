<?php

use Illuminate\Foundation\Application;
use Illuminate\Foundation\Bootstrap\LoadConfiguration;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Support\Facades\Queue;
use App\Tick;

require_once __DIR__.'/../retry.php';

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
        $origin = $root.'/origin.json';
        if (is_file($origin)) {
            $url = json_decode(file_get_contents($origin), true, flags: JSON_THROW_ON_ERROR)['origin'];
            if ($url !== '') {
                if (!is_string($url) || strlen($url) > 253
                    || !preg_match('~^https://(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$~D', $url)) {
                    throw new RuntimeException('Invalid public origin.');
                }
                $app['config']->set('app.url', $url);
                $app['config']->set('app.public_origin', $url);
            }
        }
        $app['config']->set('app.key', 'base64:'.base64_encode($key));
        $app['config']->set('database.connections.sqlite.database', $root.'/content/database.sqlite');
        $app['config']->set('filesystems.disks.local.root', $root.'/content/files');
    }
    $app['config']->set([
        'app.debug' => false,
        'queue.default' => 'database',
        'queue.connections.database.connection' => 'sqlite',
        'queue.connections.database.after_commit' => false,
        'queue.failed.driver' => 'database-uuids',
        'queue.failed.database' => 'sqlite',
        'database.connections.sqlite.busy_timeout' => 5000,
        'session.driver' => 'array',
        'cache.default' => 'file',
        'logging.default' => 'null',
    ]);
});
$app->booted(function () {
    Queue::looping(function () {
        touch(storage_path('framework/worker'));
        processStarterRetry();
    });
});
return $app;
