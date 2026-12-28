// The one screen: the web app, a toolbar, and a line about the Live Activity.
import SwiftUI

struct ContentView: View {
    @State private var activities = CarActivityManager()
    @State private var reloadToken = 0
    @State private var isLoading = true
    @State private var errorText: String?
    @State private var popup: PopupWindow?
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL

    private let visitorID = VisitorID.current

    var body: some View {
        NavigationStack {
            Group {
                if let url = AppConfig.webURL(visitorID: visitorID) {
                    ZStack(alignment: .top) {
                        Color(.systemBackground)
                        WebViewContainer(
                            url: url,
                            visitorID: visitorID,
                            reloadToken: reloadToken,
                            onMessage: { message in Task { await activities.handle(message) } },
                            isLoading: $isLoading,
                            errorText: $errorText,
                            popup: $popup
                        )
                        if isLoading {
                            VStack(spacing: 8) {
                                ProgressView()
                                Text("Loading…").font(.footnote).foregroundStyle(.secondary)
                            }
                            .padding(.top, 40)
                        }
                        if let errorText {
                            Text(errorText)
                                .font(.footnote)
                                .padding(8)
                                .background(.red.opacity(0.85), in: RoundedRectangle(cornerRadius: 8))
                                .foregroundStyle(.white)
                                .padding(.top, 12)
                        }
                    }
                } else {
                    ConfigMissingView()
                }
            }
            .navigationTitle("Smart Car")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button { reloadToken += 1 } label: { Image(systemName: "arrow.clockwise") }
                    Menu {
                        Button("Open in Safari", systemImage: "safari") {
                            if let url = AppConfig.plainWebURL { openURL(url) }
                        }
                        Button("Test Live Activity (3 min)", systemImage: "timer") {
                            Task {
                                await activities.startEngine(
                                    endsAt: .now.addingTimeInterval(180), targetTempC: 22, cabinTempC: 12)
                            }
                        }
                        Button("End Live Activity", systemImage: "xmark.circle", role: .destructive) {
                            Task { await activities.end() }
                        }
                    } label: {
                        Image(systemName: "ellipsis.circle")
                    }
                }
            }
            .safeAreaInset(edge: .bottom) {
                Text(activities.statusText)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 6)
                    .background(.bar)
            }
        }
        .sheet(item: $popup) { window in
            NavigationStack {
                PopupWebView(webView: window.webView)
                    .navigationTitle("Sign in")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("Cancel") { popup = nil }
                        }
                    }
            }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await activities.endIfExpired() } }
        }
    }
}

private struct ConfigMissingView: View {
    var body: some View {
        ContentUnavailableView {
            Label("Web address not set", systemImage: "link.badge.plus")
        } description: {
            Text("Set CAR_WEB_HOST in the project's Build Settings to the host that serves the web app, for example your tunnel's host name.")
        }
    }
}

#Preview {
    ContentView()
}
