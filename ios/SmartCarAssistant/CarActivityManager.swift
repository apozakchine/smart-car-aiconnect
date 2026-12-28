// Starts, updates and ends the warm-up Live Activity from the messages the web page sends.
import ActivityKit
import Foundation
import Observation

@MainActor
@Observable
final class CarActivityManager {
    /// A short line for the screen: what the Live Activity is doing, or why it is not running.
    private(set) var statusText = "No warm-up running"

    private var activity: Activity<CarActivityAttributes>?
    private var state: CarActivityAttributes.ContentState?
    private var endTask: Task<Void, Never>?

    init() {
        // An activity may survive an app relaunch. Adopt it, or end it if its time is over.
        if let existing = Activity<CarActivityAttributes>.activities.first {
            activity = existing
            state = existing.content.state
            if let endsAt = existing.content.state.endsAt, endsAt > .now {
                scheduleEnd(at: endsAt)
                statusText = "Warm-up until \(endsAt.formatted(date: .omitted, time: .shortened))"
            } else {
                Task { await end() }
            }
        }
    }

    func handle(_ message: CarActivityMessage) async {
        switch message {
        case let .engineStarted(endsAt, _, target, cabin):
            await startEngine(endsAt: endsAt, targetTempC: target, cabinTempC: cabin)
        case let .climateChanged(enabled, target, cabin):
            await changeClimate(enabled: enabled, targetTempC: target, cabinTempC: cabin)
        }
    }

    /// Starts the activity, or updates it when one is already running. A new engine run replaces the old timer.
    func startEngine(endsAt: Date, targetTempC: Double, cabinTempC: Double) async {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else {
            statusText = "Live Activities are off. Turn them on in Settings > Smart Car."
            return
        }
        let newState = CarActivityAttributes.ContentState(
            targetTempC: targetTempC, cabinTempC: cabinTempC, startedAt: .now, endsAt: endsAt, engineRunning: true)
        let content = ActivityContent(state: newState, staleDate: endsAt)
        if let activity {
            await activity.update(content)
        } else {
            do {
                activity = try Activity.request(
                    attributes: CarActivityAttributes(vehicleName: "My car"), content: content, pushType: nil)
            } catch {
                statusText = "Could not start the Live Activity: \(error.localizedDescription)"
                return
            }
        }
        state = newState
        scheduleEnd(at: endsAt)
        statusText = "Warm-up until \(endsAt.formatted(date: .omitted, time: .shortened))"
    }

    /// Updates the target temperature of a running activity. With the climate off and no engine, the activity ends.
    func changeClimate(enabled: Bool, targetTempC: Double, cabinTempC: Double) async {
        guard let activity, var current = state else { return }
        current.targetTempC = targetTempC
        current.cabinTempC = cabinTempC
        state = current
        if !enabled && !current.engineRunning {
            await end()
            return
        }
        await activity.update(ActivityContent(state: current, staleDate: current.endsAt))
    }

    /// Ends the activity and shows a finished state for a minute.
    func end() async {
        endTask?.cancel()
        endTask = nil
        guard let activity else { return }
        var final = state ?? activity.content.state
        final.engineRunning = false
        final.startedAt = nil
        final.endsAt = nil
        await activity.end(ActivityContent(state: final, staleDate: nil), dismissalPolicy: .after(.now + 60))
        self.activity = nil
        state = nil
        statusText = "No warm-up running"
    }

    private func scheduleEnd(at date: Date) {
        endTask?.cancel()
        endTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(max(0, date.timeIntervalSinceNow)))
            guard !Task.isCancelled else { return }
            await self?.end()
        }
    }

    /// Called when the app comes to the foreground: its timer task may not have run while it was suspended.
    func endIfExpired() async {
        if let endsAt = state?.endsAt, endsAt <= .now { await end() }
    }
}
