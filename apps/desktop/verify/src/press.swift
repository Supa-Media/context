// One press in the middle of an app's window: `swift press.swift <pid>`.
// A page cannot press itself, and a browser asks for the screen only after a real one.
import CoreGraphics
import Foundation

let owner = Int(CommandLine.arguments[1])!
let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]]
let frames = windows
    .filter { $0["kCGWindowOwnerPID"] as? Int == owner && $0["kCGWindowLayer"] as? Int == 0 }
    .compactMap { CGRect(dictionaryRepresentation: $0["kCGWindowBounds"] as! CFDictionary) }
guard let frame = frames.max(by: { $0.width < $1.width }) else { exit(1) }
for kind in [CGEventType.leftMouseDown, .leftMouseUp] {
    CGEvent(mouseEventSource: nil, mouseType: kind, mouseCursorPosition: CGPoint(x: frame.midX, y: frame.midY), mouseButton: .left)!
        .post(tap: .cghidEventTap)
    usleep(80_000)
}
