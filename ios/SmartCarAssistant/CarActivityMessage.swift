// The messages the web page posts to window.webkit.messageHandlers.carActivity (see web/src/lib/carBridge.ts).
import Foundation

enum CarActivityMessage {
    case engineStarted(endsAt: Date, durationMinutes: Int, targetTempC: Double, cabinTempC: Double)
    case climateChanged(enabled: Bool, targetTempC: Double, cabinTempC: Double)

    /// Reads the dictionary WebKit hands over. Returns nil for anything that is not a message the app knows.
    init?(body: Any) {
        guard let dictionary = body as? [String: Any], let type = dictionary["type"] as? String else { return nil }
        func number(_ key: String) -> Double? { (dictionary[key] as? NSNumber)?.doubleValue }

        switch type {
        case "engineStarted":
            guard let text = dictionary["endsAt"] as? String, let endsAt = Self.parseDate(text),
                  let target = number("targetTempC"), let cabin = number("cabinTempC"),
                  let minutes = number("durationMinutes") else { return nil }
            self = .engineStarted(endsAt: endsAt, durationMinutes: Int(minutes), targetTempC: target, cabinTempC: cabin)
        case "climateChanged":
            guard let enabled = dictionary["enabled"] as? Bool,
                  let target = number("targetTempC"), let cabin = number("cabinTempC") else { return nil }
            self = .climateChanged(enabled: enabled, targetTempC: target, cabinTempC: cabin)
        default:
            return nil
        }
    }

    /// The server writes dates like 2026-12-27T10:10:00.000Z, with milliseconds.
    private static func parseDate(_ text: String) -> Date? {
        let withFraction = ISO8601DateFormatter()
        withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = withFraction.date(from: text) { return date }
        return ISO8601DateFormatter().date(from: text)
    }
}
