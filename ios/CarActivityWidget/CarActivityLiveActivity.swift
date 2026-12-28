// The Live Activity: the lock screen banner and the Dynamic Island, with a countdown to the end of the warm-up.
import ActivityKit
import SwiftUI
import WidgetKit

struct CarActivityLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: CarActivityAttributes.self) { context in
            LockScreenView(state: context.state, name: context.attributes.vehicleName)
                .activityBackgroundTint(Color.black.opacity(0.75))
                .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Label("\(Int(context.state.targetTempC.rounded()))°C", systemImage: "thermometer.sun.fill")
                        .font(.headline)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    CountdownText(state: context.state).font(.headline)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    ProgressLine(state: context.state)
                }
            } compactLeading: {
                Image(systemName: "car.fill")
            } compactTrailing: {
                CountdownText(state: context.state).frame(maxWidth: 52)
            } minimal: {
                Image(systemName: "car.fill")
            }
        }
    }
}

private struct LockScreenView: View {
    let state: CarActivityAttributes.ContentState
    let name: String

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Label(name, systemImage: "car.fill").font(.headline)
                Spacer()
                CountdownText(state: state).font(.title3.weight(.semibold))
            }
            HStack(spacing: 16) {
                Label("Target \(Int(state.targetTempC.rounded()))°C", systemImage: "thermometer.sun.fill")
                Label("Cabin \(Int(state.cabinTempC.rounded()))°C", systemImage: "thermometer.medium")
            }
            .font(.subheadline)
            ProgressLine(state: state)
        }
        .padding()
        .foregroundStyle(.white)
    }
}

/// The time left, counting down by itself. Shows a plain label when there is no timer.
private struct CountdownText: View {
    let state: CarActivityAttributes.ContentState

    var body: some View {
        if let endsAt = state.endsAt, endsAt > .now {
            Text(timerInterval: Date.now...endsAt, countsDown: true)
                .monospacedDigit()
                .multilineTextAlignment(.trailing)
        } else {
            Text(state.engineRunning ? "Running" : "Done")
        }
    }
}

private struct ProgressLine: View {
    let state: CarActivityAttributes.ContentState

    var body: some View {
        if let startedAt = state.startedAt, let endsAt = state.endsAt, endsAt > startedAt, endsAt > .now {
            ProgressView(timerInterval: startedAt...endsAt, countsDown: false) { EmptyView() } currentValueLabel: { EmptyView() }
                .tint(.orange)
        } else {
            ProgressView(value: 1).tint(.green)
        }
    }
}
