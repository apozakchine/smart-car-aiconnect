// Describes the Live Activity. This file belongs to both the app and the widget extension targets.
import ActivityKit
import Foundation

struct CarActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var targetTempC: Double
        var cabinTempC: Double
        /// When the warm-up started and when it ends. Both are nil while only the climate control is on.
        var startedAt: Date?
        var endsAt: Date?
        var engineRunning: Bool
    }

    var vehicleName: String
}
