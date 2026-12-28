// Where the web app lives. The host comes from the build setting CAR_WEB_HOST, which Info.plist and the
// entitlements read too, so there is one place to change it (project > Build Settings > CAR_WEB_HOST).
import Foundation

enum AppConfig {
    static var webHost: String {
        (Bundle.main.object(forInfoDictionaryKey: "CarWebHost") as? String) ?? ""
    }

    static var isConfigured: Bool {
        !webHost.isEmpty && !webHost.contains("REPLACE")
    }

    /// The page to load, with the visitor id the app keeps so the web app shows the same car and chat history.
    static func webURL(visitorID: String) -> URL? {
        guard isConfigured else { return nil }
        var components = URLComponents()
        components.scheme = "https"
        components.host = webHost
        components.queryItems = [
            URLQueryItem(name: "visitor", value: visitorID),
            URLQueryItem(name: "app", value: "ios"),
        ]
        return components.url
    }

    /// The page without the app-only parameters, for "Open in Safari" (where AI Wallet works).
    static var plainWebURL: URL? {
        isConfigured ? URL(string: "https://\(webHost)") : nil
    }

    static func isOwnHost(_ host: String?) -> Bool {
        guard let host else { return false }
        return host.lowercased() == webHost.lowercased()
    }
}
