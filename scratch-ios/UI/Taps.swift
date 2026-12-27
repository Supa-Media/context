import XCTest
final class Taps: XCTestCase {
  let base = "http://127.0.0.1:4180"
  var safari: XCUIApplication!
  var dx = 0.0, dy = 0.0
  func get(_ path: String) -> String {
    let done = expectation(description: "get"); var out = ""
    URLSession.shared.dataTask(with: URL(string: base + path)!) { d, _, _ in out = String(data: d ?? Data(), encoding: .utf8) ?? ""; done.fulfill() }.resume()
    wait(for: [done], timeout: 30); return out
  }
  func enc(_ s: String) -> String { s.addingPercentEncoding(withAllowedCharacters: .alphanumerics)! }
  func log(_ m: String) { _ = get("/__log?m=" + enc(m)) }
  func ask(_ q: [String: Any]) -> String { get("/__ask?q=" + enc(String(data: try! JSONSerialization.data(withJSONObject: q), encoding: .utf8)!)) }
  func obj(_ s: String) -> [String: Any]? { (try? JSONSerialization.jsonObject(with: Data(s.utf8), options: [.fragmentsAllowed])) as? [String: Any] }
  func web() -> XCUIElement { safari.webViews.firstMatch }
  func at(_ x: Double, _ y: Double) -> XCUICoordinate { web().coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x + dx, dy: y + dy)) }
  func shot(_ n: String) { let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot()); a.name = n; a.lifetime = .keepAlways; add(a) }
  func ready() { for _ in 0..<40 { if obj(ask(["k": "state"])) != nil { break }; usleep(500_000) }; sleep(3) }
  func rect(_ q: [String: Any]) -> [String: Any]? { var r = q; r["k"] = "rect"; return obj(ask(r)) }
  func drag(_ a: [Double], _ b: [Double]) {
    guard let s = obj(ask(["k": "state"])), let w = s["w"] as? Double, let h = s["h"] as? Double else { log("NOSTATE for drag"); return }
    at(a[0] * w, a[1] * h).press(forDuration: 0.05, thenDragTo: at(b[0] * w, b[1] * h))
    sleep(2)
  }
  func testSteps() throws {
    continueAfterFailure = true
    safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
    safari.launch(); sleep(5)
    for label in ["Continue", "Not Now"] { if safari.buttons[label].exists { safari.buttons[label].tap(); sleep(2) } }
    safari.open(URL(string: base + "/before.html")!); sleep(6); ready()
    log("web frame \(web().frame) screen \(XCUIScreen.main.screenshot().image.size)")
    // Where a touch lands against where it was aimed.
    at(150, 300).tap(); sleep(2)
    if let s = obj(ask(["k": "state"])), let t = s["touch"] as? [Double] { dx = 150 - t[0]; dy = 300 - t[1]; log("CALIBRATE aimed 150,300 landed \(t) viewport \(s["w"] ?? 0)x\(s["h"] ?? 0)") } else { log("CALIBRATE no touch seen"); shot("000-calibrate") }
    let steps = try JSONSerialization.jsonObject(with: Data(get("/__steps").utf8)) as! [[String: Any]]
    for (i, step) in steps.enumerated() {
      let op = step["op"] as! String
      switch op {
      case "go":
        if !web().exists { safari.launch(); sleep(3) }
        if ask(["k": "go", "url": step["url"]!]) != "true" { safari.open(URL(string: base + (step["url"] as! String))!) }
        sleep(2); ready()
      case "tap":
        var q = step["q"] as! [String: Any]; if step["last"] != nil { q["last"] = true }
        var r: [String: Any]? = nil
        for _ in 0..<6 { r = rect(q); if r != nil { break }; usleep(500_000) }
        if let r = r { at(r["x"] as! Double, r["y"] as! Double).tap(); log("TAP \(i) \(q) size \(r["w"]!)x\(r["h"]!)"); sleep(3) } else { log("NOTFOUND \(i) \(q)"); shot("notfound-\(i)") }
      case "until":
        var found = false
        for _ in 0..<14 {
          let q = step["q"] as! [String: Any]
          var there = rect(q) != nil
          if step["after"] != nil { there = there && rect(["text": "Harbor paint is kept in the shed."]) != nil }
          if there { found = true; break }
          if step["dir"] as! String == "up" { drag([0.5, 0.75], [0.5, 0.4]) } else { drag([0.5, 0.4], [0.5, 0.75]) }
        }
        if !found { log("UNTIL-NOTFOUND \(i) \(step["q"]!)") }
      case "drag": drag(step["from"] as! [Double], step["to"] as! [Double])
      case "edge":
        let y = web().frame.midY
        let o = safari.coordinate(withNormalizedOffset: .zero)
        let speed = step["speed"] as? String ?? "default"
        let v: XCUIGestureVelocity = speed == "slow" ? .slow : speed == "fast" ? .fast : .default
        o.withOffset(CGVector(dx: step["x"] as? Double ?? 1, dy: y)).press(forDuration: 0.05, thenDragTo: o.withOffset(CGVector(dx: safari.frame.width * 0.95, dy: y)), withVelocity: v, thenHoldForDuration: speed == "slow" ? 0.3 : 0)
        sleep(3); ready()
      case "pull":
        let o = safari.coordinate(withNormalizedOffset: .zero)
        o.withOffset(CGVector(dx: safari.frame.width / 2, dy: safari.frame.height * 0.22)).press(forDuration: 0.05, thenDragTo: o.withOffset(CGVector(dx: safari.frame.width / 2, dy: safari.frame.height * 0.92)), withVelocity: .slow, thenHoldForDuration: 1.0)
        sleep(4); ready()
      case "dismiss":
        if safari.buttons["Continue"].waitForExistence(timeout: 3) { safari.buttons["Continue"].tap(); log("DISMISSED keyboard tip"); sleep(2) }
      case "press":
        let b = safari.webViews.buttons[step["label"] as! String].firstMatch
        if b.waitForExistence(timeout: 5) { b.tap(); log("PRESSED \(step["label"]!)"); sleep(4) } else { log("NOTFOUND press \(step["label"]!)") }
      case "log": log(step["m"] as! String)
      case "type": safari.typeText(step["text"] as! String); sleep(2)
      case "wait": sleep(UInt32(step["s"] as! Int))
      case "mark": _ = ask(["k": "mark"])
      case "marked": log("MARK \(step["name"]!) page-not-reloaded=\(ask(["k": "marked"]))")
      case "see":
        let n = step["name"] as! String
        shot(n); log("STATE \(n) " + ask(["k": "state"]))
      default: break
      }
    }
  }
}
