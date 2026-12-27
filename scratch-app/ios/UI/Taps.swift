import XCTest
import ObjectiveC
// The driver waits for the app to go idle around every touch, which cost about two minutes a step here. Skip that wait.
func skipIdleWaits() -> [String] {
  var done: [String] = []
  guard let c: AnyClass = NSClassFromString("XCUIApplicationProcess") else { return done }
  let one: @convention(block) (AnyObject, Bool) -> Void = { _, _ in }
  let two: @convention(block) (AnyObject, Bool, Bool) -> Void = { _, _, _ in }
  let names: [(String, Any)] = [("waitForQuiescenceIncludingAnimationsIdle:", one), ("waitForQuiescenceIncludingAnimationsIdle:isPreEvent:", two)]
  for (name, block) in names {
    if let m = class_getInstanceMethod(c, NSSelectorFromString(name)) { method_setImplementation(m, imp_implementationWithBlock(block)); done.append(name) }
  }
  return done
}
// Drives the simulator build of the app with real touches. Steps come from a JSON file on the runner. Made-up data only.
final class Taps: XCTestCase {
  var app: XCUIApplication!
  let env = ProcessInfo.processInfo.environment
  var out: String { env["OUT"]! }
  func log(_ m: String) {
    let p = out + "/results.log"
    if !FileManager.default.fileExists(atPath: p) { FileManager.default.createFile(atPath: p, contents: nil) }
    let h = FileHandle(forWritingAtPath: p)!; h.seekToEndOfFile(); h.write((m + "\n").data(using: .utf8)!); h.closeFile()
  }
  func shot(_ n: String, dump: Bool) {
    try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: out + "/" + n + ".png"))
    if dump { try? app.debugDescription.write(toFile: out + "/" + n + ".txt", atomically: true, encoding: .utf8) }
  }
  func find(_ s: [String: Any]) -> XCUIElement? {
    let p: NSPredicate
    if let v = s["id"] as? String { p = NSPredicate(format: "identifier == %@", v) }
    else if let v = s["label"] as? String { p = NSPredicate(format: "label MATCHES %@", v) }
    else { p = NSPredicate(format: "placeholderValue == %@", s["placeholder"] as! String) }
    let q = app.descendants(matching: .any).matching(p)
    for _ in 0..<8 {
      var hits = q.allElementsBoundByIndex.filter { $0.exists && !$0.frame.isEmpty && app.frame.contains(CGPoint(x: $0.frame.midX, y: $0.frame.midY)) }
      if s["last"] != nil { hits.reverse() }
      if let e = hits.first { return e }
      usleep(500_000)
    }
    return nil
  }
  func pt(_ x: Double, _ y: Double) -> XCUICoordinate { app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)) }
  func testSteps() throws {
    continueAfterFailure = true
    log("IDLE-WAITS-SKIPPED \(skipIdleWaits())")
    app = XCUIApplication(bundleIdentifier: "lc.context.mobile")
    app.launch(); sleep(6)
    let steps = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: env["STEPS"]!))) as! [[String: Any]]
    for (i, s) in steps.enumerated() {
      let op = s["op"] as! String
      log("STEP \(i) \(op) t=\(Int(Date().timeIntervalSince1970))")
      if app.state != .runningForeground { log("APP-NOT-FOREGROUND before \(i) \(op) state \(app.state.rawValue)"); app.activate(); sleep(2) }
      switch op {
      case "open": app.open(URL(string: s["url"] as! String)!); sleep(4)
      case "relaunch": app.terminate(); app.launch(); sleep(5)
      case "tap":
        if let e = find(s) { log("TAP \(i) \(s) frame \(e.frame)"); e.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap(); sleep(3) }
        else { log("NOTFOUND \(i) \(s)"); shot("notfound-\(i)", dump: true) }
      case "frame": if let e = find(s) { log("FRAME \(i) \(s) \(e.frame)") } else { log("NOTFOUND \(i) \(s)") }
      case "xy": let a = s["at"] as! [Double]; pt(a[0], a[1]).tap(); sleep(3)
      case "swipe":
        let a = s["from"] as! [Double], b = s["to"] as! [Double]
        pt(a[0], a[1]).press(forDuration: 0.05, thenDragTo: pt(b[0], b[1])); sleep(2)
      case "type": app.typeText(s["text"] as! String); sleep(2)
      case "keyboard": log("KEYBOARD \(i) shown=\(app.keyboards.count > 0) \(app.keyboards.count > 0 ? "\(app.keyboards.firstMatch.frame)" : "")")
      case "dismisstip": if app.buttons["Continue"].waitForExistence(timeout: 3) { app.buttons["Continue"].tap(); sleep(2) }
      case "flick":
        let a = s["from"] as! [Double], b = s["to"] as! [Double]
        pt(a[0], a[1]).press(forDuration: 0, thenDragTo: pt(b[0], b[1]), withVelocity: .fast, thenHoldForDuration: 0); sleep(3)
      case "wait": sleep(UInt32(s["s"] as! Int))
      case "shot": shot(s["name"] as! String, dump: true); log("SHOT \(s["name"]!)")
      case "log": log(s["m"] as! String)
      default: log("UNKNOWN \(op)")
      }
    }
    log("DONE app state \(app.state.rawValue) screen \(app.frame)")
  }
}
