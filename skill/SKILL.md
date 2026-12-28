---
name: aiconnect-ios-webview
description: "Wrap a website that uses AI Connect in a native iOS app (SwiftUI or UIKit, WKWebView) and make it work there: handle the missing AI Wallet, the sign-in window, passkeys and Face ID for verify rules (Associated Domains, developer mode, App-Bound Domains), and a safe JS-to-Swift bridge for features such as Live Activities. Use when building or reviewing an iOS app that embeds an AI Connect site, when sign-in opens Safari and never returns, when a passkey prompt ends as Cancelled inside the app, or when the user mentions WKWebView, SwiftUI wrapper, Live Activity, window.open, apple-app-site-association or Associated Domains."
metadata:
  author: apozakchine
  version: "0.1.0"
---

# AI Connect inside an iOS `WKWebView` app

AI Wallet lives in Safari and in the TensorPass app. A third-party app's `WKWebView` does **not** get `window.aiwallet`. Plan for that first, then add passkeys, the sign-in window and the native bridge.

Everything below comes from a working app (SwiftUI + `WKWebView` + a Live Activity) in front of a React site with an MCP server. Items marked **(verify on device)** depend on Apple behaviour that is easy to get wrong and could not be asserted from the documentation alone.

## 0. What works in a web view

| Feature | In the app's `WKWebView` |
|---|---|
| Visitor's own ChatGPT / Claude / Gemini plan (AI Wallet) | **No.** Offer "Open in Safari" (or the TensorPass app) for it. |
| Sign in with TensorPass, OpenRouter | Yes, through a sign-in window you must handle (section 3). Google sign-in is blocked in embedded web views; GitHub and email-code sign-in work. |
| TensorPass free answers (3 per 24 h per site) | May be refused for the in-app view even when they work in Safari. Do not promise them; always show another way in. |
| Passkeys / Face ID (`verify` rules) | Yes, after the app is associated with the domain (section 2). |
| Tool approval cards, MCP tools, `renderToolResults` | Yes, they are plain web code. |

## 1. Web side

```ts
const client = new AiConnect({
  siteKey: window.CAR_CONFIG?.siteKey ?? import.meta.env.VITE_TENSORPASS_SITE_KEY,
});
```

- **Always pass a `siteKey`.** Without it the connect window offers only OpenRouter.
- **Sign-in return page.** With no `signInCallback` the sign-in returns to the page itself and finishes as it loads. If you set `signInCallback`, the route must exist and call `finishSignIn()` (from `@tensorpass/aiconnect/callback`).
- **Isolating people.** Newer SDK releases take a `visitor` prop on the modules. Check that your installed version exports it (0.1.27 does not). Otherwise isolate on your server: the app passes its own random id (`?visitor=<32 hex>`), the page sends it to a session endpoint that sets the cookie your API reads.
- **Detect the app** with `window.webkit?.messageHandlers?.<name>` or a `window.__NATIVE__` flag injected at document start, to hide buttons that cannot work there.

### Bridge to native: post once per tool call

`renderToolResults` runs again on every render. Never post from it directly: send from a component that remembers which call ids it already sent.

```tsx
const sent = new Set<string>();
export function NativeNotifier({ callId, message }: { callId: string; message: unknown | null }) {
  useEffect(() => {
    if (!message || sent.has(callId)) return;
    sent.add(callId);
    window.webkit?.messageHandlers?.carActivity?.postMessage(message);
  }, [callId, message]);
  return null;
}
// renderToolResults={(turn) => turn.tools.filter(isCommand).map((t) =>
//   <NativeNotifier key={t.call.id} callId={t.call.id} message={messageFor(t)} />)}
```

Build the message only from a **successful** result, and skip results whose effect is already over (for example an engine run whose end time has passed), so a conversation restored from `sessionStorage` does not restart a Live Activity.

## 2. Passkeys and Face ID (`verifyAction`)

`navigator.credentials` in a `WKWebView` works when the app is associated with the site's domain.

1. **Serve `/.well-known/apple-app-site-association`** over HTTPS, no redirect, JSON:
   ```json
   { "webcredentials": { "apps": ["TEAMID.com.example.app"] } }
   ```
2. **Associated Domains capability**: Signing & Capabilities > + Capability > Associated Domains > `webcredentials:your-stable-host.example`. Needs a paid developer account and a **stable host** (a tunnel address that changes breaks the binding).
3. **Development: add `?mode=developer`** (`webcredentials:host?mode=developer`). Otherwise iOS asks Apple's CDN, which can answer 404 for a new domain for hours or days (check: `curl https://app-site-association.cdn-apple.com/a/v1/<host>`), and `navigator.credentials.get` fails with `NotAllowedError`, which an app easily shows as "Cancelled". Developer mode needs Developer Mode on the phone and **Settings > Developer > Associated Domains Development** switched on. Remove `?mode=developer` for TestFlight and App Store builds.
4. **App-Bound Domains**: set `WKAppBoundDomains` in Info.plist and `configuration.limitsNavigationsToAppBoundDomains = true` before the first load. **(verify on device)** whether your OS version needs this for WebAuthn. If you turn the limit on, every host a navigation may reach must be in the list, including the sign-in providers (`tensorpass.app`, `plan.tensorpass.app`, `openrouter.ai`, `github.com`, ...), or the sign-in window will fail to load.
5. Reinstall the app after changing associations: the check happens at install time.

Server side, bind each passkey challenge to the exact tool call and its arguments, and issue the one-time approval token only for the tools your `verify` rules name.

## 3. The sign-in window (`window.open`)

The SDK opens the window **empty during the tap** (`window.open('')`, an `about:blank` address) and sends it to the provider afterwards. It treats a `null` return as "popup blocked" and then moves the page itself to the provider.

Wrong (breaks the page): load the request into the main view and return `nil`, or open Safari. The sign-in then ends in another process and never reaches the page.

SDK-side handling of web sign-in inside app web views is being changed in tensorpass/aiconnect#1487, #1604 and #1680. Check their status before relying on this section. If the SDK handles the case itself, the host-app popup code may become unnecessary.

Right: return a child web view and show it, so it stays the page's opened window.

```swift
struct PopupWindow: Identifiable { let id = UUID(); let webView: WKWebView }

// in the WKUIDelegate
func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
             for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    let url = navigationAction.request.url
    let scheme = url?.scheme?.lowercased() ?? "about"
    guard ["about", "http", "https"].contains(scheme) else {   // about:blank must open a window too
        if let url { UIApplication.shared.open(url) }
        return nil
    }
    let popup = WKWebView(frame: .zero, configuration: configuration)   // use the configuration you are given
    popup.navigationDelegate = self
    popup.uiDelegate = self
    parent.popup = PopupWindow(webView: popup)                          // shown in a .sheet(item:)
    return popup
}

func webViewDidClose(_ webView: WKWebView) {            // the page called window.close() after signing in
    if parent.popup?.webView === webView { parent.popup = nil }
}
```

In `decidePolicyFor`, let the popup (`webView !== mainWebView`) navigate to any `http(s)` address; only the main view applies your "open external links in Safari" rule. Ignore loading and error callbacks of the popup in the main view's spinner and retry logic.

## 4. The JS-to-Swift bridge

```swift
@MainActor final class ScriptMessageProxy: NSObject, WKScriptMessageHandler {   // weak: the controller retains handlers
    private weak var target: WKScriptMessageHandler?
    init(target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        target?.userContentController(c, didReceive: m)
    }
}
// register: controller.add(ScriptMessageProxy(target: coordinator), name: "carActivity")
// teardown (dismantleUIView): removeScriptMessageHandler(forName: "carActivity")

func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
    guard message.name == "carActivity",
          message.frameInfo.isMainFrame,                                   // not an iframe
          AppConfig.isOwnHost(message.frameInfo.request.url?.host),        // not a foreign page
          let command = Command(body: message.body) else { return }        // parse defensively, ignore unknown types
    handle(command)
}
```

A message from the page is a request, not a decision: validate every field and let native code refuse impossible values (past dates, huge numbers). For a Live Activity, add `NSSupportsLiveActivities`, a widget extension target that shares the `ActivityAttributes` file with the app, and end activities when their time is over (also when the app returns to the foreground).

## 5. First launch and robustness

- Give the app an explicit launch screen (a color and an image in the asset catalog, `UILaunchScreen` in Info.plist). A generated empty one is a black screen.
- The first page load after a fresh install can fail or stall. Retry up to three times with a short pause, add a 12 s watchdog, and set the web view's own background (`isOpaque = false`, `backgroundColor`, `underPageBackgroundColor`) so a dark page does not look like a hang.
- Reload on `webViewWebContentProcessDidTerminate`.
- Pass the Info.plist and entitlements the web host through one build setting (for example `CAR_WEB_HOST`) so the host is written in one place.

## 6. Pitfalls seen in practice

| Symptom | Cause |
|---|---|
| Passkey prompt ends as "Cancelled" only inside the app | The app is not associated yet: CDN 404, missing `?mode=developer`, Developer Mode or Associated Domains Development off, app not reinstalled. |
| Sign-in opens Safari and never comes back | The `window.open('')` window was refused (`about:blank` not handled), so the SDK fell back to a tab redirect that your navigation rule sent to Safari. |
| Sign-in window shows a load error | The provider host is not in `WKAppBoundDomains` while navigation is limited. |
| Sign-in with Google fails | Google blocks embedded web views. Offer GitHub, an email code, or Safari. |
| Live Activity starts several times | The message was posted from `renderToolResults` without remembering call ids. |
| "Free answers are not available here" | Do not rely on free answers in the app; offer TensorPass sign-in and Safari. |
| No scheme in the run menu after editing the project | Quit Xcode before changing project files; keep shared schemes in `xcshareddata`. |

## 7. Checklist

- [ ] `siteKey` is set; a way in other than free answers is visible in the app.
- [ ] "Open in Safari" is in the native toolbar for users with an AI plan.
- [ ] AASA is served from the domain (200, JSON, no redirect); `TEAMID.bundle.id` matches the signed app.
- [ ] Associated Domains capability present; `?mode=developer` only in development builds.
- [ ] `createWebViewWith` returns a child web view for `about:blank`, `http`, `https`, and the sheet closes on `webViewDidClose`.
- [ ] Bridge: weak proxy, handler removed on teardown, main-frame and host check, defensive parsing.
- [ ] Posts to the native side are sent once per tool call and only for successful results.
- [ ] Launch screen set; first-load retry and watchdog in place.
- [ ] Tested on a real device, after a fresh install, with a new domain.
