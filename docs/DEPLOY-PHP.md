# Deploying the demo on ordinary PHP hosting

This is the same API as the Node.js server, written in PHP, plus the built web app. Use it when the host has no Node.js 22 (most shared hosting). It needs no Composer, no database server and no build step on the host.

The package is `deploy/carassist-php.zip`. To rebuild it: `npm run bundle:php`.

## What the host needs

| Need | Notes |
|---|---|
| **PHP 8.1 or newer** | Tested on 8.1.34 and 8.2.32. |
| PHP extensions **`pdo_sqlite`** and **`openssl`** | Both are normally on. The install check in step 3 tells you if one is missing. Old SQLite versions (3.7 and newer) are fine: the code avoids newer SQL such as `ON CONFLICT ... DO UPDATE`. |
| **Apache with `mod_rewrite` and `.htaccess` allowed** | This is what Plesk uses by default. For nginx only, see "nginx" below. |
| **A valid HTTPS certificate** | Passkeys (Face ID) refuse to work without one. In Plesk: the domain > SSL/TLS Certificates > free Let's Encrypt certificate, and turn on the HTTP to HTTPS redirect. |
| **A web folder of its own: a domain or sub-domain** | The web app calls `/api/...` at the root of the address, so it cannot live in a sub-folder such as `example.com/car/`. Use a sub-domain like `car.example.com`. |
| A write-enabled `_car/storage` folder | The app keeps its SQLite database and a signing key there. |

## Install

1. In Plesk, open **Websites & Domains** > the domain or sub-domain > **PHP Settings**. Pick PHP 8.1 or newer.
2. Open **File Manager** > the domain's web folder (usually `httpdocs`). Upload `carassist-php.zip` and choose **Extract**. The folder must now contain `index.php`, `index.html`, `.htaccess`, `config.js`, `assets/` and `_car/`. (Hidden files are shown with the *Show hidden files* option; `.htaccess` must be there.)
3. Open `https://YOUR-ADDRESS/api/health`. You should see
   `{"ok":true,"checks":{"pdo_sqlite":true,"openssl":true,"storage_writable":true}}`.
   If `storage_writable` is `false`, give the web user write access to `_car/storage` (File Manager > the folder > Permissions > allow Write, or `chmod 775`). If a check is `false`, enable that PHP extension in PHP Settings.
4. Open `https://YOUR-ADDRESS/`. Press **Bind Face ID / Passkey**, then ask *"Open the trunk"*.

That is the whole install. By default the app works out its own settings from the address it is opened on.

## Settings (all optional)

Copy `_car/config.sample.php` to `_car/config.php` and uncomment what you need. Environment variables with the same meaning override the file.

| Setting | Default | When to set it |
|---|---|---|
| `rp_id` | the request's host name | If the page is reached under more than one name. |
| `origins`, `allowed_origins` | `https://<rp_id>` | Rarely. |
| `approval_key` | made once and kept in `_car/storage/approval.key` | If you want to supply your own 64+ hex characters. |
| `apple_app_id` | not set | For the iOS app: `TEAMID.bundle.id`. The server then publishes `/.well-known/apple-app-site-association` for passkeys in the app. |
| `storage_dir` | `_car/storage` | To keep the data outside the web folder (recommended, see "Hardening"). |

### Site key for free answers

Without a site key the chat answers only through AI Wallet. To give visitors free answers and "sign in with TensorPass":

1. Create a key for your domain at `https://plan.tensorpass.app/sites`.
2. Edit **`config.js`** in the web folder (no rebuild needed): `window.CAR_CONFIG = { siteKey: 'tpk_...', freeAnswers: true };`
3. Rename `.well-known/tensorpass-site.txt.example` to `tensorpass-site.txt` and put your key in it: `tensorpass-key=tpk_...`. TensorPass checks this file to confirm the domain is yours.

### iOS app

Set the app's `CAR_WEB_HOST` build setting to your host name, put `apple_app_id` into `config.php`, and open `https://YOUR-ADDRESS/.well-known/apple-app-site-association`: it must show your app id. Details: `ios/README.md`.

## Hardening (recommended for anything beyond a demo)

- **Move `_car` out of the web folder.** Put it next to `httpdocs` (for example `/var/www/vhosts/example.com/car-private/`), then set the environment variable `CAR_HOME` to that path, or change the `$home` line in `index.php`. The `.htaccess` files already deny web access to `_car`, but a folder that is not served at all cannot leak.
- Keep `_car/storage` (the database and `approval.key`) out of backups that others can read.
- The demo has **no login**: a cookie identifies the visitor. Do not put real data in it.

## nginx only (no Apache)

If the site is served by nginx alone, `.htaccess` is ignored. Add this to the site's nginx directives (Plesk: Apache & nginx Settings > Additional nginx directives):

```nginx
location ^~ /_car/ { deny all; }
location ~ ^/(api/|\.well-known/apple-app-site-association$) {
    rewrite ^ /index.php last;
}
```

## Update

Upload the new zip over the old files and extract with overwrite. Keep `_car/config.php`, `_car/storage/` and your edited `config.js` (extract the new package first, then restore your `config.js`).

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `/api/health` shows the page or 404 | `.htaccess` was not uploaded, or rewriting is off. Show hidden files; check that `mod_rewrite` and `AllowOverride` are on (Plesk: Apache & nginx Settings). |
| 500 "The server could not start" | `_car/storage` is not writable, or `pdo_sqlite` is off. Check `/api/health`; read the domain's error log. |
| The chat answers "could not read the car's data" (a tool returns an internal error) | A database error. Check the domain's PHP error log; on very old hosts confirm `/api/car` returns JSON. |
| Passkey button fails | The page is not on valid HTTPS, or the address in the browser differs from `rp_id` / `origins`. |
| "No passkey is registered" | Passkeys are tied to the cookie and to the database. A cleared cookie means a new visitor: bind the passkey again. |
| The chat asks to connect but gives no free answers | No site key in `config.js`, or the key's line is not published yet. |
| The app answers `Origin not allowed` | The page is open under a name that is not in `origins`. Add it in `config.php`. |

## How it differs from the Node.js server

Same endpoints and the same protection of `unlock_doors` and `start_engine`: a one-time approval token bound to the tool, its arguments and the visitor; replay refused; idempotency keys honoured. Differences: state lives in SQLite (so it survives restarts), the token format is the PHP server's own (they are not interchangeable), and only ES256 passkeys with "none" attestation are accepted, which covers Face ID / Touch ID, Android and Windows Hello.
