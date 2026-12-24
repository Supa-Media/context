import Foundation
import CoreGraphics
// Reads one command per line: move x y | drag x y | down | up | click n | key code flags | type text
var at = CGPoint(x: 500, y: 400)
let src = CGEventSource(stateID: .hidSystemState)
func mouse(_ t: CGEventType, _ n: Int64 = 1) { let e = CGEvent(mouseEventSource: src, mouseType: t, mouseCursorPosition: at, mouseButton: .left)!; e.setIntegerValueField(.mouseEventClickState, value: n); e.post(tap: .cghidEventTap) }
print("trusted \(CGPreflightPostEventAccess())"); fflush(stdout)
while let line = readLine() {
  let p = line.split(separator: " ", maxSplits: 2).map(String.init)
  switch p[0] {
  case "move": at = CGPoint(x: Double(p[1])!, y: Double(p[2])!); mouse(.mouseMoved)
  case "drag": at = CGPoint(x: Double(p[1])!, y: Double(p[2])!); mouse(.leftMouseDragged)
  case "down": mouse(.leftMouseDown)
  case "up": mouse(.leftMouseUp)
  case "key":
    let f = CGEventFlags(rawValue: UInt64(p[2])!); let c = CGKeyCode(p[1])!
    for d in [true, false] { let e = CGEvent(keyboardEventSource: src, virtualKey: c, keyDown: d)!; e.flags = f; e.post(tap: .cghidEventTap); usleep(20000) }
  case "type":
    for ch in line.dropFirst(5) { let u = Array(String(ch).utf16); for d in [true, false] { let e = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: d)!; e.flags = []; e.keyboardSetUnicodeString(stringLength: u.count, unicodeString: u); e.post(tap: .cghidEventTap); usleep(8000) } }
  default: break
  }
  print("ok"); fflush(stdout)
}
