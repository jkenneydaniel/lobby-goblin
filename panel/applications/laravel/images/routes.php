<?php

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;

Route::get('/up', function () {
    abort_unless(DB::table('activity')->where('id', 1)->exists(), 503);
    return response('ready');
});

Route::get('/', function () {
    $settings = json_decode(file_get_contents(base_path('instance/content/settings.json')), true, flags: JSON_THROW_ON_ERROR);
    $title = e($settings['title']);
    $message = e($settings['message']);
    $origin = config('app.public_origin');
    $canonical = $origin ? '<link rel="canonical" href="'.e($origin).'/">' : '';
    $ticks = (int) DB::table('activity')->value('ticks');

    return response(<<<HTML
        <!doctype html>
        <html lang="en">
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>$title</title>
        $canonical
        <style>
          body{margin:0;background:#f7f6f3;color:#20211f;font:1.1rem/1.6 system-ui}
          main{max-width:42rem;margin:16vh auto;padding:2rem;overflow-wrap:anywhere}
          small{color:#635d56}h1{font-size:clamp(2rem,7vw,4rem);line-height:1.1}
          p{white-space:pre-wrap}footer{border-top:1px solid #dbd8d3;padding-top:1rem;margin-top:3rem}
        </style>
        <main>
          <small>Laravel 13</small>
          <h1>$title</h1>
          <p>$message</p>
          <footer><small>Scheduled jobs completed &middot; $ticks</small></footer>
        </main>
        </html>
        HTML)->header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'");
});
