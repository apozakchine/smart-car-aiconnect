# iOS app (SwiftUI + WKWebView + Live Activity)

`SmartCarAssistant.xcodeproj` has two targets:

| Target | What it is |
|---|---|
| `SmartCarAssistant` | The app: a `WKWebView` that loads the web app, a JS bridge, and the Live Activity manager. |
| `CarActivityWidget` | A widget extension that draws the Live Activity (lock screen and Dynamic Island). |

`Shared/CarActivityAttributes.swift` belongs to both targets.

## Run it on your iPhone

Prerequisite: the web app is reachable over HTTPS on a stable host, and the server runs with `WEBAUTHN_RP_ID`, `WEBAUTHN_ORIGINS` and `APPLE_APP_ID` set. See "Testing on a phone" in the [main README](../README.md).

1. Open `ios/SmartCarAssistant.xcodeproj` in Xcode.
2. Select the project, then the **SmartCarAssistant** target, **Signing & Capabilities**: choose your **Team** and change the **Bundle Identifier** to one of yours (for example `com.apozakshin.aiconnect.car.test`).
3. Select the **CarActivityWidget** target and do the same. Its Bundle Identifier must start with the app's, plus a suffix (for example `com.apozakshin.aiconnect.car.test.CarActivityWidget`).
4. Select the project (not a target), **Build Settings**, search `CAR_WEB_HOST` and set it to your host, for example `car.example.com` (no `https://`). Info.plist, the app-bound domain list and the Associated Domains entitlement all read this one setting.
5. Put `TEAMID.bundle.id` into the server's `APPLE_APP_ID` (the Team ID is shown in Signing, or at developer.apple.com > Membership) and restart the server. Check `https://car.example.com/.well-known/apple-app-site-association` in a browser: it must show your app id.
6. Connect the iPhone, pick it as the run destination, press Run. The first time, trust your developer certificate on the phone (Settings > General > VPN & Device Management) and turn on Developer Mode if asked.
7. Allow Live Activities when iOS asks (or Settings > Smart Car > Live Activities).

### Try the Live Activity without the web app

In the app: `...` menu > **Test Live Activity (3 min)**. A countdown appears on the lock screen and in the Dynamic Island.

## What the app does

- **`WebViewContainer`** loads `https://<CAR_WEB_HOST>/?visitor=<id>&app=ios`. The visitor id is a random id kept in `UserDefaults` and passed in the URL and as `window.__CAR_VISITOR_ID__`, so the web app shows the same car and chat history for this install.
- **Navigation rules** (`WKNavigationDelegate`): pages of your host stay in the app. Everything else, such as `https://tensorpass.app/...` wallet links, `x-safari-https://...` links and app schemes, is opened with `UIApplication.shared.open`.
- **The bridge** (`WKScriptMessageHandler`, name `carActivity`): after `start_engine` or `set_climate_control` succeeds, the page posts
  - `{ "type": "engineStarted", "endsAt": "<ISO date>", "durationMinutes": 10, "targetTempC": 21, "cabinTempC": 12 }`
  - `{ "type": "climateChanged", "enabled": true, "targetTempC": 23, "cabinTempC": 14 }`

  and `CarActivityManager` starts, updates or ends the Live Activity. Only messages from your own host are accepted.
- The contract is defined on the web side in `web/src/lib/carBridge.ts` and on this side in `CarActivityMessage.swift`.

## Things to know

- **Swift language mode is 5** (the compiler is Swift 6). The code is written to be concurrency-clean (`@MainActor` where needed); to try Swift 6 mode, set **Swift Language Version** to 6 in Build Settings and fix whatever the compiler reports.
- **Passkeys in the web view** need all of: the Associated Domains entitlement (paid account), the app-id file served by your server, and the host in `WKAppBoundDomains` with `limitsNavigationsToAppBoundDomains = true` (both set up here). If a passkey prompt fails in the app, check those three first, then test the same page in Safari. The entitlement in this project is `webcredentials:$(CAR_WEB_HOST)?mode=developer`: the phone then reads the app-id file straight from your server instead of Apple's CDN (which can take hours or days to learn a new domain). It works for development builds only, and needs **Settings > Developer > Associated Domains Development** switched on (Developer Mode must be on). Remove `?mode=developer` before an App Store or TestFlight build.
- **AI Wallet does not run in a `WKWebView`.** The chat in the app answers through the free answers or a web sign in; use **Open in Safari** for the wallet. Provider sign in popups open outside the app.
- **This project was not compiled by its author's tooling.** If Xcode reports an error, send it along with the file name. If the project does not open at all, create the app by hand: New Project > iOS App (SwiftUI) named `SmartCarAssistant`, add a **Widget Extension** named `CarActivityWidget` with *Include Live Activity* checked, delete the generated Swift files, drag in the folders `SmartCarAssistant/`, `CarActivityWidget/` and `Shared/` (tick both targets for `Shared/CarActivityAttributes.swift`), merge `Info.plist` and the entitlements, and add the build setting `CAR_WEB_HOST`.
