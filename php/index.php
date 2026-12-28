<?php
// Entry point: /api/*, and the Apple app site association file. Everything else is the static web app.
declare(strict_types=1);

// "php -S localhost:8000 index.php": let the built-in server serve real files itself.
if (PHP_SAPI === 'cli-server') {
    $requested = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
    if ($requested !== '/' && is_file(__DIR__ . $requested) && !str_starts_with($requested, '/_car/')) {
        return false;
    }
}

// Where the code and the data live. To keep them out of the web root entirely, move the _car folder one level up
// and set CAR_HOME (environment variable) or edit the path below.
$home = getenv('CAR_HOME') ?: __DIR__ . '/_car';
require $home . '/src/App.php';

\Car\App::run($home, __DIR__);
