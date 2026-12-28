# Deploying the demo to a Plesk host with Node.js

This puts the web app and the API on one address, for example `https://carassist.example.com`, as a single Node.js application. It is the same code as the local version (`server/` and `web/`), packaged by one command.

## 0. Check the host first

| Need | Why | How to check |
|---|---|---|
| **Node.js 22.9 or newer** | The server's dependencies (Express 5, the MCP SDK, the passkey library) and the start script need it. Node 17 and 18 will not work. | Plesk > Websites & Domains > your domain > **Node.js**. The version list shows what the host installed. |
| **A valid HTTPS certificate** | Passkeys (Face ID) work only on HTTPS with a certificate the browser trusts. | Plesk > your domain > **SSL/TLS Certificates** > install the free **Let's Encrypt** certificate and turn on the HTTP to HTTPS redirect. |
| An address that will not change | The passkey is bound to the host name. Changing it later orphans every registered passkey. | Use a sub-domain made for the demo. |

If the Node.js panel offers only an old version (for example 17.x), ask the host to add Node.js 22 or newer to Plesk, or use the PHP build instead. Do not try to run this project on Node 17.

## 1. Build the bundle (on your computer)

```bash
npm install
cp web/.env.example web/.env        # put your site key into VITE_TENSORPASS_SITE_KEY (see step 5)
npm run bundle
```

This creates `deploy/bundle/`. It holds the server sources, `public/` (the built web app), `app.cjs` (the entry point Plesk starts), `start.mjs`, and a `package.json` that lists only what the server needs. The site key is read when the web app is built, so build after you have the key.

## 2. Upload

Upload the **contents** of `deploy/bundle/` (not the folder itself) to a folder in the domain's directory, for example `carassist.example.com/car-app/`. Use Plesk **File Manager** (upload a zip of the contents, then Extract) or any FTPS/SFTP client. Do not upload `node_modules`.

## 3. Set up the Node.js application

Plesk > your domain > **Node.js**:

| Field | Value |
|---|---|
| Node.js version | 22.9 or newer |
| Package manager | npm |
| Application mode | production |
| Document root | `car-app/public` |
| Application root | `car-app` |
| Application startup file | `app.cjs` |

Click **Enable Node.js** if the panel asks, then **NPM install** (this installs the server's dependencies on the host; it needs a few minutes).

### Environment variables

In the same panel, under **Custom environment variables**, add:

| Name | Value |
|---|---|
| `WEBAUTHN_RP_ID` | the host name only, e.g. `carassist.example.com` |
| `WEBAUTHN_ORIGINS` | `https://carassist.example.com` |
| `APPROVAL_KEY` | 64 or more random hex characters. Create one with `openssl rand -hex 32` |
| `APPLE_APP_ID` | optional: `TEAMID.your.bundle.id` of the iOS app, so the server publishes `/.well-known/apple-app-site-association` |

`ALLOWED_ORIGINS` defaults to `WEBAUTHN_ORIGINS`. `PORT` is set by Plesk: leave it out.

Click **Restart App**.

## 4. Check that it runs

```bash
curl -i https://carassist.example.com/api/session     # 200 and {"visitorId":"...","hasPasskey":false}
curl -i https://carassist.example.com/                # the page
```

Then open the address in a browser, press **Bind Face ID / Passkey**, and ask *"Open the trunk"*.

If the page shows a Passenger error or 503, open Plesk > your domain > **Logs** (and the Node.js panel's log) and look for the first error line. The usual causes are in "Troubleshooting".

## 5. Site key for free answers (optional)

Without a site key the chat works through AI Wallet only. With a key, visitors without a wallet get a few free answers and can sign in with TensorPass.

1. Create the key on `https://plan.tensorpass.app/sites` (or `npx @tensorpass/aiconnect site-key carassist.example.com`).
2. Put it in `web/.env` as `VITE_TENSORPASS_SITE_KEY=tpk_...` and run `npm run bundle` again.
3. Publish the key line so TensorPass can verify the domain: create `web/public/.well-known/tensorpass-site.txt` with the single line `tensorpass-key=tpk_...` before building. The server serves it from `/.well-known/tensorpass-site.txt`.
4. Upload the new bundle and restart the app.

## 6. Point the iOS app at it

In Xcode, set the project's build setting `CAR_WEB_HOST` to the host name (`carassist.example.com`), set the server's `APPLE_APP_ID`, and run the app. See `ios/README.md`.

## Updating

Run `npm run bundle`, upload the new files over the old ones (keep the environment variables), click **Restart App**. Run **NPM install** again only when `package.json` changed.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| NPM install stops with `EBADENGINE` | The selected Node.js is older than 22.9. Pick a newer version in the Node.js panel, or ask the host to install one. |
| 503 or "Web application could not be started" | Open the logs. Common: wrong startup file (must be `app.cjs`), wrong application root, `NPM install` not run, an old Node.js. |
| Passkey button fails, or "No passkey is registered" after a while | The app keeps passkeys in memory and loses them on every restart (Passenger also restarts idle apps). Bind the passkey again. A production site would store them in a database. |
| Passkey prompt never appears | The page is not on valid HTTPS, or `WEBAUTHN_RP_ID` / `WEBAUTHN_ORIGINS` do not match the address in the browser. |
| The chat asks to connect but offers no free answers | No site key in the build, or the domain line is not published yet. Free answers also reach three per day per visitor only. |
| `/.well-known/...` files return the home page or 404 | Make sure the file is in `web/public/.well-known/` before building, and that you uploaded the new `public/` folder. |

## Limits of this demo

State (the car, passkeys, spent tokens) is in memory and resets on restart. The demo has no login: a cookie identifies the visitor. Keep real data out of it.
