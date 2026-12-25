// Prints the wall-clock millisecond at which a process first has a normal
// window on screen. The same rule for every app measured, and outside all of them.
//   windowwatch <pid>
import CoreGraphics
import Foundation

let pid = Int(CommandLine.arguments[1])!
let deadline = Date().addingTimeInterval(30)
while Date() < deadline {
  let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
  for window in list where window[kCGWindowOwnerPID as String] as? Int == pid && window[kCGWindowLayer as String] as? Int == 0 {
    let bounds = window[kCGWindowBounds as String] as? [String: Any] ?? [:]
    if (bounds["Width"] as? Double ?? 0) > 300 && (bounds["Height"] as? Double ?? 0) > 200 {
      print(Date().timeIntervalSince1970 * 1000)
      exit(0)
    }
  }
  usleep(4000)
}
print("null")
