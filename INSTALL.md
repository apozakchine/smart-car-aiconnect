# Installation Guide

Step-by-step setup of the Smart Car AI Assistant: the web app and MCP server, a public deployment, and the iOS app. Do the parts in order; each part works on its own.

| Part | What you get | Time |
|---|---|---|
| [1. Run it locally](#1-run-it-locally) | Web app and MCP server on your computer | 5 min |
| [2. Get a TensorPass site key](#2-get-a-tensorpass-site-key) | Free answers and "Sign in with TensorPass" | 5 min |
| [3. Put it online (HTTPS)](#3-put-it-online-https) | A public demo, needed for passkeys on a phone | 15-30 min |
| [4. Build the iOS app](#4-build-the-ios-app) | The app with the Live Activity | 20 min |
| [5. Verify everything](#5-verify-everything) | A checklist | 5 min |

If something fails, see [Troubleshooting](#troubleshooting) at the end.

---

## 1. Run it locally

### Requirements
- Node.js **22.9 or newer** and npm (`node -v`)
- A desktop browser. For the assistant to answer you need an AI account in [AI Wallet](https://tensorpass.app/wallet) (Chrome, Edge, Brave, Opera, Firefox), or a site key (part 2) so the page can use TensorPass's free answers.

### Steps
```bash
npm install
npm run dev
```
This starts the MCP server on http://localhost:8787 and the web app on http://localhost:5173 (the web server forwards `/api` to the MCP server). Open http://localhost:5173.

### First try
1. Press **Bind Face ID / Passkey** in the header and confirm with Touch ID / Face ID / your device PIN.
2. Ask: *What is the battery charge and the cabin temperature?* A status card appears. No confirmation is asked.
3. Ask: *Open the trunk.* The confirmation card asks for your passkey. The status card then shows the trunk as `unlocked`.

### Optional settings (local)
Copy the examples only if you need them:

| File | Variable | Meaning |
|---|---|---|
| `web/.env` | `VITE_TENSORPASS_SITE_KEY` | Your site key (see part 2) |
| `web/.env` | `VITE_FREE_ANSWERS` | `false` turns TensorPass's free answers off |
| `server/.env` | `APPROVAL_KEY` | 64+ hex characters (`openssl rand -hex 32`). Signs approval tokens. A random key is used when unset, and tokens then die on restart. |
| `server/.env` | `WEBAUTHN_RP_ID`, `WEBAUTHN_ORIGINS`, `ALLOWED_ORIGINS` | Passkey host and allowed origins. The defaults fit `localhost:5173`. |
| `server/.env` | `APPLE_APP_ID` | `TEAMID.bundle.id` of the iOS app (part 4) |

### Run the tests
```bash
npm test            # 23 server tests + 9 web tests
npm run test:php    # 30 checks of the PHP server (needs PHP 8.1+)
npm run typecheck
```

---

## 2. Get a TensorPass site key

The key is public. It turns on free answers (3 per 24 hours per visitor), "Sign in with TensorPass" and the listing of your site in the TensorPass app. Without it the chat answers only through AI Wallet.

1. Open https://plan.tensorpass.app/sites and sign in (Google, GitHub, an email code or a passkey).
2. Type the domain where the demo will run (for example `car.example.com`) and create the key. It starts with `tpk_`.
3. Put the key where your setup reads it:
   - local development: `web/.env` as `VITE_TENSORPASS_SITE_KEY=tpk_...` (works on `localhost` too);
   - a deployed copy: the `siteKey` value in `config.js` next to `index.html` (no rebuild needed).
4. So that TensorPass can verify the domain, publish one line in the file `https://<your domain>/.well-known/tensorpass-site.txt`:
   ```
   tensorpass-key=tpk_...
   ```
   Put the file in `web/public/.well-known/tensorpass-site.txt` before building, or create it on the server. The status on the sites page changes from "Waiting for the domain" to "Waiting for Cloudflare" (the listing in Explore waits for Cloudflare's category of a new domain; this does not block the chat).

---

## 3. Put it online (HTTPS)

Passkeys (Face ID) work only on **HTTPS with a certificate the browser trusts**, and a passkey is bound to the host name. Use a stable host, for example a sub-domain made for the demo. The web app calls `/api/...` at the root of its address, so it needs its own host, not a sub-folder.

Choose one of the options.

### Option A: ordinary PHP hosting (no Node.js needed)
Most shared hosting. Needs PHP 8.1+ with `pdo_sqlite` and `openssl`, Apache with `.htaccess`.

1. Build the package (or use the ready `deploy/carassist-php.zip`): `npm run bundle:php`
2. Issue an HTTPS certificate for the host (Plesk: the domain > SSL/TLS Certificates > free Let's Encrypt certificate, and turn on the HTTP to HTTPS redirect).
3. Upload the zip into the host's web folder and extract it there. Show hidden files: `.htaccess` must be present.
4. Make sure the files are readable by the web server: files `644`, folders `755` (`_car/storage` writable by the PHP user).
5. Open `https://<your host>/api/health`. You should see `{"ok":true,"checks":{...all true}}`.
6. Open the host in a browser and try part 1's "First try".

Full details and troubleshooting: [docs/DEPLOY-PHP.md](docs/DEPLOY-PHP.md).

### Option B: a host with Node.js 22.9+ (Plesk "Node.js", a VPS)
1. Build the bundle: `npm run bundle` (creates `deploy/bundle/`).
2. Upload its contents to the application folder.
3. In Plesk > Node.js: Node.js 22.9+, startup file `app.cjs`, set the environment variables `WEBAUTHN_RP_ID`, `WEBAUTHN_ORIGINS`, `APPROVAL_KEY`, run **NPM install**, restart.

Full details: [docs/DEPLOY-PLESK.md](docs/DEPLOY-PLESK.md).

### Option C: only for trying the iPhone app against your computer
Use a **named** tunnel (a Cloudflare Tunnel with your own domain, or an ngrok static domain) pointing at `http://localhost:5173`, and set in `server/.env`:
```
WEBAUTHN_RP_ID=car.example.com
WEBAUTHN_ORIGINS=https://car.example.com
```
A random throw-away tunnel address will not do: the host is written into the iOS app, and passkeys are bound to it.

---

## 4. Build the iOS app

### Requirements
- A Mac with **Xcode 15 or newer**
- An iPhone with iOS 17 or newer, connected by cable (or paired wirelessly)
- A **paid Apple Developer account** (the app uses Associated Domains for passkeys)
- The web app from part 3, reachable over HTTPS

### Steps
1. **Close Xcode** if the project is open, then open `ios/SmartCarAssistant.xcodeproj`.
2. Select the project (blue icon), then the target **SmartCarAssistant** > **Signing & Capabilities**:
   - tick *Automatically manage signing* and choose your **Team**;
   - change **Bundle Identifier** to one of yours, for example `com.yourname.smartcar`.
3. Select the target **CarActivityWidget** and do the same. Its Bundle Identifier must be the app's identifier plus a suffix: `com.yourname.smartcar.CarActivityWidget`.
4. Select the **project** (not a target) > **Build Settings**, search `CAR_WEB_HOST` and set it to your host name **without** `https://`, for example `car.example.com`. The Info.plist, the allowed web domains and the Associated Domains entitlement all read this one setting.
5. Tell the server about the app so passkeys work inside it. Set `apple_app_id` in `_car/config.php` (PHP) or `APPLE_APP_ID` in `server/.env` (Node) to `TEAMID.bundle.id`. Your Team ID is shown in Signing & Capabilities and at developer.apple.com > Membership. Then open `https://<your host>/.well-known/apple-app-site-association`: it must show your app id.
6. On the iPhone:
   - turn on **Developer Mode** (Settings > Privacy & Security > Developer Mode) and restart;
   - turn on **Settings > Developer > Associated Domains Development** (the item appears after the phone has been connected to Xcode). The project uses `webcredentials:<host>?mode=developer`, so the phone reads the app-id file straight from your server instead of Apple's slow CDN.
7. Choose your iPhone as the run destination, press **Run**. The first time, trust your developer certificate: Settings > General > VPN & Device Management.
8. Allow Live Activities when iOS asks (or Settings > Smart Car > Live Activities).

Before a TestFlight or App Store build, remove `?mode=developer` from `ios/SmartCarAssistant/SmartCarAssistant.entitlements`.

More about the app: [ios/README.md](ios/README.md).

### What to expect in the app
- The web app loads inside the app. The first launch can take several seconds (a launch screen with the car icon shows meanwhile).
- **Menu (...) > Test Live Activity (3 min)** shows the warm-up timer on the lock screen and in the Dynamic Island without any server.
- **Continue with TensorPass** opens a sign-in window inside the app. Sign in with GitHub or an email code. Google blocks sign-in inside embedded windows.
- **AI Wallet does not run inside an app web view.** For your own ChatGPT/Claude/Gemini plan use **Menu > Open in Safari**.

---

## 5. Verify everything

| # | Check | Expected |
|---|---|---|
| 1 | `https://<host>/api/health` (PHP build) | `{"ok":true,...}` with all checks `true` |
| 2 | Open the host in a browser | The page with the status card and the chat |
| 3 | Press **Bind Face ID / Passkey** | The system passkey prompt, then "Passkey bound" |
| 4 | Ask "What is the battery and temperature?" | A status card, no confirmation |
| 5 | Ask "Set the climate to 23" | A confirmation card, then the status shows climate on |
| 6 | Ask "Open the trunk" | A passkey prompt, then the trunk shows `unlocked` |
| 7 | Ask "Start the engine for 10 minutes" | A passkey prompt, engine `running` until a time; on iPhone a Live Activity with a countdown |
| 8 | Repeat a confirmed command with the same approval (developer tests) | `replayed` (covered by `npm test`) |
| 9 | `https://<host>/.well-known/tensorpass-site.txt` | Your key line |

---

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `EBADENGINE` on `npm install` | Node.js is older than 22.9. Install a newer one. |
| The page loads but the assistant says it has no AI | No AI Wallet and no site key. Add a site key (part 2), or install AI Wallet, or use **Continue with TensorPass** / OpenRouter in the connect window. |
| "Free answers are not available here" | The key is missing, was created for another domain, the 3 answers per 24 hours are used up, or the page runs inside an app web view. Use **Continue with TensorPass** (5 free answers a week) or **Open in Safari**. |
| The page shows an old connect window after you changed the key | The browser cached `config.js`. Clear the site's data, or open a private window. |
| "Waiting for Cloudflare" on the key's page | Normal for a new domain. It affects only the listing in TensorPass's Explore. |
| The chat says "could not read the car's data" | The server's tool failed. Open `https://<host>/api/car`: it must return JSON. On PHP hosting check the error log; very old SQLite versions are supported, a missing `pdo_sqlite` is not. |
| 403 Forbidden on every page (PHP hosting) | File permissions (`rw-------`). Set files to `644` and folders to `755`; check that `.htaccess` was uploaded. |
| 503 Service Unavailable (Plesk) | Node.js is enabled for a domain that runs PHP, or the Node application cannot start. Disable Node.js for the domain, or fix its startup file and Node.js version. |
| The passkey button ends with "Cancelled" in the browser | You dismissed the prompt, the page is not on valid HTTPS, or the address differs from `WEBAUTHN_RP_ID` / `WEBAUTHN_ORIGINS`. |
| "Cancelled" inside the iOS app only | The app is not yet associated with the site. Check part 4 steps 5-6: the app-id file shows your `TEAMID.bundle.id`, Developer Mode and Associated Domains Development are on, and the app was reinstalled after the change. Passkeys always work in Safari. |
| Xcode: "No profiles for '...' were found" | Choose your Team and a Bundle Identifier of your own in Signing & Capabilities, for both targets. |
| Xcode: the run scheme is missing | Quit Xcode completely and reopen the project (the schemes are in `ios/SmartCarAssistant.xcodeproj/xcshareddata`). Do not edit project files while Xcode is open. |
| Black screen for a few seconds on the first launch | The launch screen and the first page load. The app retries a failed first load by itself. |
| The sign-in window opens in Safari and does not come back | Use the latest app build (the sign-in window opens inside the app). If it persists, send the Xcode console output. |
| `/.well-known/apple-app-site-association` returns 404 | `apple_app_id` / `APPLE_APP_ID` is not set. |

## Security notes
- The demo has **no login**: a cookie identifies the visitor. Keep real data out of it.
- State (the car, passkeys) is kept in memory (Node) or in SQLite (PHP). Move `_car` out of the web folder on a real host (see [docs/DEPLOY-PHP.md](docs/DEPLOY-PHP.md)).
- Never commit `.env` files, `_car/config.php`, `_car/storage/` or signing keys.
- If you gave anyone FTP, SSH or panel passwords while setting up, change them afterwards.
