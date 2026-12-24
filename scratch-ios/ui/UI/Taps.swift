import XCTest
final class Taps: XCTestCase {
  let base = "http://127.0.0.1:4180"
  func get(_ path: String) -> String {
    let done = expectation(description: "get"); var out = ""
    URLSession.shared.dataTask(with: URL(string: base + path)!) { d, _, _ in out = String(data: d ?? Data(), encoding: .utf8) ?? ""; done.fulfill() }.resume()
    wait(for: [done], timeout: 20); return out
  }
  func shot(_ n: String) { let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot()); a.name = n; a.lifetime = .keepAlways; add(a) }
  func testTaps() throws {
    let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
    safari.launch(); sleep(4)
    var n = 0
    // name, seconds held (0 is a plain tap), paragraph, how far down it. The first two only clear Safari's own tips.
    let plan: [(String, Double, Int, Double)] = [("warmup", 0, 1, 0.5), ("warmup", 0, 1, 0.5)]
      + (0..<4).flatMap { _ in [("tap", 0, 0, 0.1), ("tap", 0, 0, 0.5), ("tap", 0, 1, 0.1), ("tap", 0, 1, 0.9)] }
      + (0..<4).flatMap { _ in [("hold", 1.0, 0, 0.5), ("hold", 1.0, 1, 0.5)] }
    for (kind, held, para, down) in plan {
      n += 1
      safari.open(URL(string: "\(base)/e2e-fixture?run=\(n)")!)
      var spot = ""
      for _ in 0..<40 { usleep(500_000); spot = get("/spot?run=\(n)&para=\(para)&down=\(down)"); if !spot.isEmpty { break } }
      let web = safari.webViews.firstMatch
      let p = spot.split(separator: ",").compactMap { Double($0) }
      guard p.count == 2, web.waitForExistence(timeout: 10) else { _ = get("/say?run=\(n)&m=noplace"); shot("\(n)-noplace"); continue }
      sleep(2)
      let at = web.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0)).withOffset(CGVector(dx: p[0], dy: p[1]))
      if held > 0 { at.press(forDuration: held) } else { at.tap() }
      sleep(3)
      let keys = safari.keyboards.count > 0
      _ = get("/done?run=\(n)&kind=\(kind)&para=\(para)&down=\(down)&keys=\(keys)&top=\(Int(web.frame.minY))")
      shot("\(n)-\(kind)-\(para)")
      if keys || kind == "tap" { safari.terminate(); safari.launch(); sleep(1) }
    }
  }
}
