// A stable random id for this install. The web app uses it to keep one car and one chat history per person.
// It is not a login: anyone who knows the id can use that car, which is fine for a demo.
import Foundation

enum VisitorID {
    private static let key = "visitorID"

    static var current: String {
        if let stored = UserDefaults.standard.string(forKey: key), stored.count == 32 {
            return stored
        }
        let created = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
        UserDefaults.standard.set(created, forKey: key)
        return created
    }
}
