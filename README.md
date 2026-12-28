# Smart Car AI Assistant

A demo of a connected-car assistant built on [AI Connect](https://github.com/tensorpass/aiconnect). The assistant answers on the visitor's own AI account, reads the car through an MCP server, and asks for **Face ID / a passkey** before it does anything that matters (unlock the doors, start the engine). A small iOS app wraps the web page and mirrors the engine warm-up as a **Live Activity**.

```
                  ┌────────────────────────── iPhone ──────────────────────────┐
                  │  SmartCarAssistant app (SwiftUI)                            │
                  │   └─ WKWebView ──► web app          Live Activity ◄── ActivityKit
                  │                     │  ▲ carActivity bridge (JS ─► Swift) │
                  └─────────────────────┼──┼────────────────────────────────────┘
                                        │  │
 Browser / WKWebView                    ▼  │
 ┌───────────────────────────────┐   ┌─────────────────────────────────────────┐
 │ web/  React + AI Connect      │   │ server/  Node + Express                 │
 │  AiChatInline, approval rules │──►│  /api/mcp          MCP tools (4)        │
 │  passkey: navigator.credentials│  │  /api/webauthn/*   passkey + token      │
 │  telemetry card in the chat   │◄──│  approval token (one time, per call)    │
 └───────────────────────────────┘   └─────────────────────────────────────────┘
```

## How a critical command is protected

1. The model calls `unlock_doors` or `start_engine`. The `verify` rule in `web/src/App.tsx` holds the call, in every approval mode.
2. The page asks `/api/webauthn/challenge` for a challenge **bound to this tool and these exact arguments**, and the user confirms with Face ID / a passkey.
3. `/api/webauthn/verify` checks the assertion and returns a signed, one time **approval token** (valid 2 minutes) for that call only. Only the two critical tools can get one.
4. AI Connect sends the call to the MCP server with the token in `_meta`. The tool checks, in this order: the idempotency key (a browser may send one approved call twice, and the copies must share one answer), then `verifyApprovalToken` (tool, arguments, visitor, expiry, not spent before).
5. A missing, wrong or reused token gives a tool error `403 Forbidden` with a code: `approval_required`, `arguments`, `tool`, `visitor`, `expired` or `replayed`.

> **New here? Follow the step-by-step [Installation Guide](INSTALL.md).**

## Requirements

- Node.js 22.9 or later and npm
- For the phone: Xcode 15 or later, an iPhone with iOS 17+, an Apple Developer account (passkeys in an app need Associated Domains), and an HTTPS address for the web app (see [Testing on a phone](#testing-on-a-phone))

## Quick start

```bash
npm install
cp web/.env.example web/.env       # optional: add your TensorPass site key
cp server/.env.example server/.env # optional
npm run dev                        # server on :8787, web on http://localhost:5173
```

Open http://localhost:5173 in a desktop browser with [AI Wallet](https://tensorpass.app/wallet) installed (or sign in with OpenRouter / use the free answers when the page has a site key).

1. Press **Bind Face ID / Passkey** in the header (about 10 seconds).
2. Ask *"What is the battery and cabin temperature?"* — a status card appears in the chat, no confirmation.
3. Ask *"Open the trunk"* — a confirmation card asks for Face ID / the passkey, then the trunk shows `unlocked`.

### Configuration

| File | Variable | Purpose |
|---|---|---|
| `web/.env` | `VITE_TENSORPASS_SITE_KEY` | Site key (`npx @tensorpass/aiconnect site-key your.domain`). Enables free answers and sign in with TensorPass. |
| `web/.env` | `VITE_FREE_ANSWERS` | `false` turns TensorPass's free answers off. They go to free models whose providers may train on prompts. The car data here is mock data. |
| `server/.env` | `APPROVAL_KEY` | 64+ hex chars. Signs approval tokens. A random key is used when unset (tokens die on restart). |
| `server/.env` | `WEBAUTHN_RP_ID`, `WEBAUTHN_ORIGINS`, `ALLOWED_ORIGINS` | Passkey relying party and allowed origins. Defaults fit `localhost:5173`. |
| `server/.env` | `APPLE_APP_ID` | `TEAMID.bundle.id` of the iOS app. Makes the server publish `/.well-known/apple-app-site-association`. |

## Testing on a phone

Passkeys need HTTPS and a **stable host name** (the passkey is bound to it). A throw-away tunnel address that changes on every run will not do for the iOS app, because the host is also written into the app's entitlements.

1. Give the dev server a stable HTTPS address, for example a [named Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) or an ngrok static domain, pointing at `http://localhost:5173` (Vite proxies `/api` and `/.well-known` to the server).
2. In `server/.env`:
   ```
   WEBAUTHN_RP_ID=car.example.com
   WEBAUTHN_ORIGINS=https://car.example.com
   APPLE_APP_ID=ABCDE12345.com.apozakshin.aiconnect.car.test
   ```
3. Restart `npm run dev`. Open `https://car.example.com` in Safari on the iPhone to test the web app alone.
4. For the app, follow [ios/README.md](ios/README.md).

## Deploying to a server

- **Plesk with Node.js 22.9+:** [docs/DEPLOY-PLESK.md](docs/DEPLOY-PLESK.md) (`npm run bundle` builds one folder to upload).
- **Ordinary PHP hosting (no Node.js):** [docs/DEPLOY-PHP.md](docs/DEPLOY-PHP.md). The PHP version of the server in `php/` is packaged with the web app by `npm run bundle:php` into `deploy/carassist-php.zip`.
- The Node server can also serve the built web app itself: with `web/dist` built, `npm start -w server` serves the page and the API on one port.

## Acceptance checklist

| # | Criterion | How it is covered |
|---|---|---|
| 1 | `npm run dev` starts the web app and the MCP server | Root script runs both with `concurrently`. |
| 2 | "What is the battery and temperature?" calls `get_vehicle_telemetry` with no confirmation and draws a status card | Tool has `readOnlyHint: true`; `renderToolResults` draws the card. |
| 3 | "Open the trunk" asks for Face ID / a passkey, the server checks the token and the trunk becomes `unlocked` | `verify` rule, `server/src/server.test.ts` ("passkey flow"). |
| 4 | The same `approvalToken` sent again is rejected (`replayed`) | `server/src/tools.test.ts` and `server.test.ts`. |
| 5 | `ios/` holds a working Xcode project with a SwiftUI wrapper and a Live Activity | `ios/SmartCarAssistant.xcodeproj`. Needs a build on your Mac. |

## Tests

```bash
npm test          # 23 server tests, 9 web tests
npm run test:php  # 30 checks for the PHP server (needs PHP 8.1+)
npm run typecheck
npm run build
```

The server tests drive a real MCP client over HTTP and run the whole passkey flow with a software authenticator (`server/src/softAuthenticator.ts`), so the token, replay and idempotency logic is covered without a device. They do **not** cover Face ID itself, AI Wallet, or the iOS app.

## Project layout

```
server/   MCP server, passkey endpoints, approval tokens (src/*.test.ts next to the code)
php/      the same server in PHP, for hosts without Node.js (see docs/DEPLOY-PHP.md)
web/      React 19 + Vite app (AiChatInline, approval policy, passkey client, status card)
ios/      Xcode project: SmartCarAssistant (SwiftUI + WKWebView) and CarActivityWidget (Live Activity)
```

## Notes and known limits

- **State is in memory.** The car, passkeys, challenges and spent tokens vanish on restart. A real site would use a database and a shared token store.
- **The visitor is a cookie.** `car_visitor` stands in for a login. The iOS app passes its own id (`?visitor=`) so the app keeps one car and one chat history. It is demo identity, not authentication.
- **Published SDK differences.** `@tensorpass/aiconnect` 0.1.27 does not yet export `IDEMPOTENCY_KEY_META` or the `visitor` prop that the README on `main` describes. The server defines the constant itself and treats a missing key as "no idempotency key" (the token is single use anyway); visitor isolation uses the cookie. Re-check after upgrading.
- **AI Wallet is not available inside a `WKWebView`.** In the app the chat answers through the free answers (needs the site key) or a web sign in. The app's menu has **Open in Safari**, where the wallet works.
- **Passkeys inside the app's web view** rely on Associated Domains and App-Bound Domains. Passkeys in Safari do not need the app at all.

## AI assistance

This project was written with Claude Sonnet 5.5 (Anthropic): the server, the web app, the tests, the Swift sources, the Xcode project file and this documentation. The Swift code and the Xcode project were not compiled by the assistant; they were checked by reading and by validating the project file's structure.

## License

Apache-2.0, like AI Connect.
