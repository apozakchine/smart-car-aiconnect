// The widget extension's entry point. It holds one widget: the warm-up Live Activity.
import SwiftUI
import WidgetKit

@main
struct CarActivityWidgetBundle: WidgetBundle {
    var body: some Widget {
        CarActivityLiveActivity()
    }
}
