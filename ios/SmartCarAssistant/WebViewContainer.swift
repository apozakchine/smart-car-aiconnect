// A WKWebView for the web app, with the JS bridge to the Live Activity and the navigation rules.
import SwiftUI
import UIKit
import WebKit

/// A window the page opened with window.open (the TensorPass or OpenRouter sign-in). It is shown in a sheet.
/// It must stay a child of the page's web view, so the sign-in can hand its result back to the page.
struct PopupWindow: Identifiable {
    let id = UUID()
    let webView: WKWebView
}

struct PopupWebView: UIViewRepresentable {
    let webView: WKWebView
    func makeUIView(context: Context) -> WKWebView { webView }
    func updateUIView(_ webView: WKWebView, context: Context) {}
}

struct WebViewContainer: UIViewRepresentable {
    let url: URL
    let visitorID: String
    /// Change this value to reload the page.
    let reloadToken: Int
    let onMessage: (CarActivityMessage) -> Void
    @Binding var isLoading: Bool
    @Binding var errorText: String?
    @Binding var popup: PopupWindow?

    func makeCoordinator() -> Coordinator {
        Coordinator(parent: self)
    }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true
        // Passkeys in a web view work only for the app-bound domains listed in Info.plist (WKAppBoundDomains).
        configuration.limitsNavigationsToAppBoundDomains = true

        let controller = configuration.userContentController
        controller.add(ScriptMessageProxy(target: context.coordinator), name: "carActivity")
        let script = "window.__CAR_VISITOR_ID__ = \"\(visitorID)\"; window.__CAR_NATIVE__ = true;"
        controller.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))

        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = true
        #if DEBUG
        webView.isInspectable = true // Safari > Develop > your iPhone, to read the page's console
        #endif
        // Until the page paints, show the system background, not a black view (the page itself is dark in dark mode).
        webView.isOpaque = false
        webView.backgroundColor = .systemBackground
        webView.scrollView.backgroundColor = .systemBackground
        webView.underPageBackgroundColor = .systemBackground
        context.coordinator.loadedToken = reloadToken
        context.coordinator.mainWebView = webView
        context.coordinator.load(webView)
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        context.coordinator.parent = self
        if context.coordinator.loadedToken != reloadToken {
            context.coordinator.loadedToken = reloadToken
            context.coordinator.retries = 0
            if webView.url == nil {
                context.coordinator.load(webView)
            } else {
                webView.reload()
            }
        }
    }

    static func dismantleUIView(_ webView: WKWebView, coordinator: Coordinator) {
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "carActivity")
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
        var parent: WebViewContainer
        var loadedToken = 0
        /// The page's own web view. Other web views are sign-in windows the page opened.
        weak var mainWebView: WKWebView?
        /// How many automatic reloads were made for the current page. The first load after an install can fail or
        /// stall while the web view's process starts up; a second attempt then goes through.
        var retries = 0
        private var watchdog: Task<Void, Never>?
        private static let maxRetries = 3

        init(parent: WebViewContainer) {
            self.parent = parent
        }

        func load(_ webView: WKWebView) {
            webView.load(URLRequest(url: parent.url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15))
        }

        /// Reloads after a short pause, up to a few times. Returns false when it gave up.
        @discardableResult
        private func retryLoad(_ webView: WKWebView) -> Bool {
            guard retries < Self.maxRetries else { return false }
            retries += 1
            watchdog?.cancel()
            Task { [weak self, weak webView] in
                try? await Task.sleep(for: .seconds(1.2))
                guard let self, let webView else { return }
                self.load(webView)
            }
            return true
        }

        /// If a load neither finishes nor fails within 12 seconds, stop it and try again.
        private func startWatchdog(_ webView: WKWebView) {
            watchdog?.cancel()
            watchdog = Task { [weak self, weak webView] in
                try? await Task.sleep(for: .seconds(12))
                guard !Task.isCancelled, let self, let webView, self.parent.isLoading else { return }
                webView.stopLoading()
                if !self.retryLoad(webView) {
                    self.parent.isLoading = false
                    self.parent.errorText = "The page did not load. Check the connection and press reload."
                }
            }
        }

        // MARK: Navigation

        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
            guard let url = navigationAction.request.url else { return .cancel }
            let scheme = url.scheme?.lowercased() ?? ""
            let isMainFrame = navigationAction.targetFrame?.isMainFrame ?? true

            if ["about", "blob", "data"].contains(scheme) { return .allow }
            guard isMainFrame else { return .allow }

            // A sign-in window stays in the app, wherever the provider sends it. Only other schemes leave.
            if webView !== mainWebView {
                if scheme == "http" || scheme == "https" { return .allow }
                _ = await UIApplication.shared.open(url)
                return .cancel
            }

            // Wallet and other external links (https://tensorpass.app/..., x-safari-https://..., app schemes) leave the app.
            if scheme == "http" || scheme == "https" {
                if AppConfig.isOwnHost(url.host) { return .allow }
            }
            _ = await UIApplication.shared.open(url)
            return .cancel
        }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            guard webView === mainWebView else { return }
            parent.isLoading = true
            parent.errorText = nil
            startWatchdog(webView)
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            guard webView === mainWebView else { return }
            watchdog?.cancel()
            retries = 0
            parent.isLoading = false
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            report(error, in: webView)
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            report(error, in: webView)
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            guard webView === mainWebView else { return }
            load(webView)
        }

        private func report(_ error: Error, in webView: WKWebView) {
            guard webView === mainWebView else { return }
            let code = (error as NSError).code
            guard code != NSURLErrorCancelled else { return }
            if retryLoad(webView) { return } // keep the spinner up while retrying
            watchdog?.cancel()
            parent.isLoading = false
            parent.errorText = error.localizedDescription
        }

        // MARK: window.open (for example a provider sign-in popup)

        func webView(
            _ webView: WKWebView,
            createWebViewWith configuration: WKWebViewConfiguration,
            for navigationAction: WKNavigationAction,
            windowFeatures: WKWindowFeatures
        ) -> WKWebView? {
            // The SDK opens the sign-in window empty (window.open('')) during the tap and sends it to the provider
            // afterwards, so an empty or about:blank address must open a window too.
            let url = navigationAction.request.url
            let scheme = url?.scheme?.lowercased() ?? "about"
            guard scheme == "about" || scheme == "http" || scheme == "https" else {
                if let url { UIApplication.shared.open(url) }
                return nil
            }
            // Open the window inside the app, as a child of this page. The sign-in then hands its result to the page
            // (postMessage / BroadcastChannel), which a hop through Safari would break.
            let popupView = WKWebView(frame: .zero, configuration: configuration)
            popupView.navigationDelegate = self
            popupView.uiDelegate = self
            popupView.isOpaque = false
            popupView.backgroundColor = .systemBackground
            #if DEBUG
            popupView.isInspectable = true
            #endif
            parent.popup = PopupWindow(webView: popupView)
            return popupView
        }

        /// The page closed its window (window.close(), after the sign-in finished).
        func webViewDidClose(_ webView: WKWebView) {
            if parent.popup?.webView === webView { parent.popup = nil }
        }

        // MARK: JS bridge

        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.name == "carActivity", message.frameInfo.isMainFrame,
                  AppConfig.isOwnHost(message.frameInfo.request.url?.host),
                  let parsed = CarActivityMessage(body: message.body) else { return }
            parent.onMessage(parsed)
        }
    }
}

/// WKUserContentController keeps its handlers alive. A weak proxy stops that from keeping the coordinator alive.
@MainActor
private final class ScriptMessageProxy: NSObject, WKScriptMessageHandler {
    private weak var target: WKScriptMessageHandler?

    init(target: WKScriptMessageHandler) {
        self.target = target
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}
