
// This code is appended to a temporary copy so it can call the private views.
private struct FixtureContext {
  let attributes: ContextMeetingActivityAttributes
  let state: ContextMeetingActivityAttributes.ContentState
  init(_ original: ActivityViewContext<ContextMeetingActivityAttributes>) {
    attributes = original.attributes
    state = original.state
  }
  init(paused: Bool) {
    attributes = .init(meetingId: "fixture-meeting")
    state = .init(title: "Tuesday crew meeting", controlToken: "synthetic-only",
                  phase: paused ? "paused" : "recording", recordedMilliseconds: 1112000,
                  recordingSince: paused ? nil : Date())
  }
}
private extension MeetingLockScreenView {
  init(context: ActivityViewContext<ContextMeetingActivityAttributes>) {
    self.init(context: FixtureContext(context))
  }
}
private extension MeetingActions {
  init(context: ActivityViewContext<ContextMeetingActivityAttributes>) {
    self.init(context: FixtureContext(context))
  }
}

@main
struct EvidenceApp: App {
  var body: some Scene {
    WindowGroup { FixtureScreen() }
  }
}

private struct FixtureScreen: View {
  private let dark = ProcessInfo.processInfo.arguments.contains("--dark")
  private let island = ProcessInfo.processInfo.arguments.contains("--island")
  @State private var context = FixtureContext(paused: false)
  @State private var result = "Ready"

  var body: some View {
    VStack(spacing: 24) {
      Text(island ? "Island components" : "Lock Screen content")
        .font(.caption)
      if island {
        VStack(spacing: 16) {
          HStack {
            RecordingGlyph(phase: context.state.phase, island: true)
            Spacer()
            Text(context.state.title).font(.system(.headline, design: .serif)).lineLimit(1)
            Spacer()
            MeetingTimer(state: context.state, compact: true).fixedSize()
          }
          MeetingActions(context: context)
        }
        .padding(12)
        .foregroundStyle(.white)
        .background(Color.black)
        .environment(\.colorScheme, .dark)
      } else {
        MeetingLockScreenView(context: context)
          .background(MeetingInk.paper)
      }
      Text(result).accessibilityIdentifier("received")
    }
    .padding(.horizontal, 12)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(Color(uiColor: .secondarySystemBackground))
    .preferredColorScheme(dark ? .dark : .light)
    .environment(\.openURL, OpenURLAction { url in
      // Never dispatch to a URL handler. Check the exact synthetic destination.
      let note = "context://meetings/fixture-meeting"
      if url.absoluteString == note {
        result = "Opened note"
      } else {
        let prefix = note + "?activityAction="
        let suffix = "&controlToken=synthetic-only"
        let next = context.state.phase == "paused" ? "resume" : "pause"
        if url.absoluteString == prefix + next + suffix {
          context = FixtureContext(paused: next == "pause")
          result = next == "pause" ? "Paused" : "Resumed"
        } else if url.absoluteString == prefix + "end" + suffix {
          result = "Ended"
        } else {
          result = "Unexpected destination"
        }
      }
      return .handled
    })
  }
}
