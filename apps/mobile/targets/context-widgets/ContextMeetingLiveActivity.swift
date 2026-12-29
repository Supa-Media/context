import ActivityKit
import SwiftUI
import WidgetKit
import UIKit

// v1 controls are authenticated deep links: tapping opens Context (and may
// require unlock) before the app verifies the meeting id and acts; the widget
// extension never controls the recorder cross-process.

@available(iOSApplicationExtension 16.1, *)
struct ContextMeetingLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: ContextMeetingActivityAttributes.self) { context in
      MeetingLockScreenView(context: context)
        .activityBackgroundTint(MeetingInk.paper)
        .activitySystemActionForegroundColor(MeetingInk.text)
        .widgetURL(meetingURL(context.attributes.meetingId))
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          RecordingGlyph(phase: context.state.phase, island: true)
        }
        DynamicIslandExpandedRegion(.trailing) {
          MeetingTimer(state: context.state, compact: true)
        }
        DynamicIslandExpandedRegion(.center) {
          Text(context.state.title)
            .font(.system(.headline, design: .serif))
            .lineLimit(1)
        }
        DynamicIslandExpandedRegion(.bottom) {
          MeetingActions(context: context)
            .environment(\.colorScheme, .dark)
        }
      } compactLeading: {
        RecordingGlyph(phase: context.state.phase, island: true)
      } compactTrailing: {
        MeetingTimer(state: context.state, compact: true)
      } minimal: {
        RecordingGlyph(phase: context.state.phase, island: true)
      }
      .widgetURL(meetingURL(context.attributes.meetingId))
      .keylineTint(MeetingInk.islandAccent)
    }
  }
}

@available(iOSApplicationExtension 16.1, *)
private struct MeetingLockScreenView: View {
  let context: ActivityViewContext<ContextMeetingActivityAttributes>

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      VStack(alignment: .leading, spacing: 4) {
        HStack(spacing: 8) {
          RecordingGlyph(phase: context.state.phase)
            .accessibilityHidden(true)
          Text(context.state.phase == "paused" ? "Recording paused" : "Recording")
            .font(.subheadline)
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .layoutPriority(1)
          Spacer(minLength: 0)
          MeetingTimer(state: context.state, compact: false)
            .multilineTextAlignment(.trailing)
            .lineLimit(1)
        }
        Text(context.state.title)
          .font(.system(.title3, design: .serif).weight(.semibold))
          .lineLimit(1)
      }
      MeetingActions(context: context)
    }
    .padding(16)
    .dynamicTypeSize(...DynamicTypeSize.xLarge)
    .foregroundStyle(MeetingInk.text)
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Context meeting recording")
  }
}

// WidgetKit runs in a separate extension with no React theme. Mirror the
// Paper/Graphite roles in features/design/tokens/colors.ts. The Island stays dark.
private enum MeetingInk {
  static let paper = color(0xFFFDF9, 0x100F0E)
  static let text = color(0x1A1714, 0xEDE8E0)
  static let accent = color(0x2A45CF, 0x8A9BF2)
  static let islandAccent = color(0x8A9BF2, 0x8A9BF2)
  static let waiting = color(0x96600A, 0xDFAC52)
  static let primary = color(0x2A45CF, 0xEDE8E0)
  static let primaryLabel = color(0xFFFDF9, 0x1A1714)

  private static func color(_ light: Int, _ dark: Int) -> Color {
    Color(uiColor: UIColor { traits in
      let rgb = traits.userInterfaceStyle == .dark ? dark : light
      return UIColor(red: CGFloat(rgb >> 16) / 255,
                     green: CGFloat((rgb >> 8) & 255) / 255,
                     blue: CGFloat(rgb & 255) / 255, alpha: 1)
    })
  }
}

@available(iOSApplicationExtension 16.1, *)
private struct MeetingActions: View {
  let context: ActivityViewContext<ContextMeetingActivityAttributes>
  @Environment(\.colorScheme) private var scheme

  var body: some View {
    let paused = context.state.phase == "paused"
    let shape = RoundedRectangle(cornerRadius: 10)
    let edge = MeetingInk.text.opacity(scheme == .dark ? 0.14 : 0.18)
    HStack(spacing: 8) {
      Link(destination: meetingURL(context.attributes.meetingId)) {
        Text("Open note")
          .frame(maxWidth: .infinity, minHeight: 44)
          .foregroundStyle(MeetingInk.primaryLabel)
          .background(MeetingInk.primary, in: shape)
      }
      Link(destination: actionURL(context.attributes.meetingId, action: paused ? "resume" : "pause", controlToken: context.state.controlToken)) {
        Text(paused ? "Resume" : "Pause")
          .frame(maxWidth: .infinity, minHeight: 44)
          .overlay(shape.strokeBorder(edge))
      }
      Link(destination: actionURL(context.attributes.meetingId, action: "end", controlToken: context.state.controlToken)) {
        Text("End")
          .frame(maxWidth: .infinity, minHeight: 44)
          .overlay(shape.strokeBorder(edge))
      }
    }
    .foregroundStyle(MeetingInk.text)
    .font(.subheadline.weight(.semibold))
    .lineLimit(1)
    .minimumScaleFactor(0.75)
  }
}

@available(iOSApplicationExtension 16.1, *)
private struct RecordingGlyph: View {
  let phase: String
  var island = false

  var body: some View {
    let paused = phase == "paused"
    // The mic and pause strokes from features/design/components/icons/strokes.ts.
    Path { path in
      let strokes: [[CGPoint]] = paused
        ? [[CGPoint(x: 34, y: 18), CGPoint(x: 34, y: 82)],
           [CGPoint(x: 66, y: 18), CGPoint(x: 66, y: 82)]]
        : [[CGPoint(x: 37, y: 30), CGPoint(x: 41, y: 14), CGPoint(x: 50, y: 9),
            CGPoint(x: 59, y: 14), CGPoint(x: 63, y: 30), CGPoint(x: 62, y: 46),
            CGPoint(x: 50, y: 56), CGPoint(x: 38, y: 46), CGPoint(x: 37, y: 28)],
           [CGPoint(x: 19, y: 46), CGPoint(x: 27, y: 68), CGPoint(x: 50, y: 77),
            CGPoint(x: 73, y: 68), CGPoint(x: 81, y: 46)],
           [CGPoint(x: 50, y: 78), CGPoint(x: 50, y: 92)]]
      for stroke in strokes {
        path.addLines(stroke.map { CGPoint(x: $0.x * 0.2, y: $0.y * 0.2) })
      }
    }
    .stroke(paused ? MeetingInk.waiting : MeetingInk.accent,
            style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
    .frame(width: 20, height: 20)
    .environment(\.colorScheme, island ? .dark : scheme)
    .accessibilityLabel(paused ? "Paused" : "Microphone recording")
  }

  @Environment(\.colorScheme) private var scheme
}

@available(iOSApplicationExtension 16.1, *)
private struct MeetingTimer: View {
  let state: ContextMeetingActivityAttributes.ContentState
  let compact: Bool

  var body: some View {
    Group {
      if state.phase == "recording", let since = state.recordingSince {
        Text(since.addingTimeInterval(-state.recordedMilliseconds / 1_000), style: .timer)
      } else {
        Text(formatDuration(state.recordedMilliseconds))
      }
    }
    .font(compact ? .caption.monospacedDigit() : .headline.monospacedDigit())
    .accessibilityLabel("Elapsed recording time")
  }
}

private func meetingURL(_ meetingId: String) -> URL {
  URL(string: "context://meetings/\(meetingId)")!
}

private func actionURL(_ meetingId: String, action: String, controlToken: String) -> URL {
  var components = URLComponents(string: "context://meetings/\(meetingId)")!
  components.queryItems = [
    URLQueryItem(name: "activityAction", value: action),
    URLQueryItem(name: "controlToken", value: controlToken),
  ]
  return components.url!
}

private func formatDuration(_ milliseconds: Double) -> String {
  let total = max(0, Int(milliseconds / 1_000))
  return String(format: "%d:%02d", total / 60, total % 60)
}
