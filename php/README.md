# PHP version of the server

The same API as `../server` (Node.js), for hosts without Node.js. Install and settings: [../docs/DEPLOY-PHP.md](../docs/DEPLOY-PHP.md).

```
index.php          entry point (also the router for `php -S`)
.htaccess          sends /api/* to index.php (Apache)
_car/src/          the code: App (routes, CORS), Mcp, Tools, Tokens, Passkeys, Cbor, Car, Db, Config, Util
_car/storage/      SQLite database and the signing key (created at run time)
tests/run.php      unit tests, no framework: php tests/run.php
```

## Run it locally

```bash
php -S localhost:8000 index.php        # from this folder; PHP 8.1+ with pdo_sqlite and openssl
```

## Test it

```bash
php tests/run.php                       # 30 checks: tokens, replay, idempotency, MCP protocol

# The Node test suite (real MCP client, passkey flow with a software authenticator) against the PHP server:
CAR_STORAGE=/tmp/car-store WEBAUTHN_RP_ID=localhost WEBAUTHN_ORIGINS=http://localhost:5173 \
  PHP_CLI_SERVER_WORKERS=4 php -S 127.0.0.1:8802 index.php &
cd ../server && TEST_BASE_URL=http://127.0.0.1:8802 node --import tsx --test src/server.test.ts
```

## Build the package

`npm run bundle:php` (from the project root) builds the web app, adds this folder, and writes `deploy/carassist-php.zip`.
