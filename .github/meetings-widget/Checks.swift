import XCTest

final class Checks: XCTestCase {
  @MainActor
  func testControls() {
    continueAfterFailure = false
    let app = XCUIApplication()
    for mode in ["light", "dark", "island"] {
      app.launchArguments = ["--" + mode, "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
      app.launch()
      let receipt = app.staticTexts["received"]
      func waitFor(_ value: String) {
        let condition = NSPredicate(format: "label == %@", value)
        let expectation = XCTNSPredicateExpectation(predicate: condition, object: receipt)
        XCTAssertEqual(XCTWaiter.wait(for: [expectation], timeout: 8), .completed)
      }
      func control(_ label: String) -> XCUIElement {
        let element = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
        XCTAssertTrue(element.waitForExistence(timeout: 5))
        XCTAssertTrue(element.isHittable)
        return element
      }
      func capture(_ state: String, _ middle: String) {
        let controls = ["Open note", middle, "End"].map { control($0).frame }
        for rect in controls {
          XCTAssertTrue(app.frame.contains(rect))
          XCTAssertGreaterThanOrEqual(rect.height, 43.5)
          XCTAssertGreaterThanOrEqual(rect.width, 43.5)
        }
        XCTAssertLessThanOrEqual(controls[0].maxX, controls[1].minX)
        XCTAssertLessThanOrEqual(controls[1].maxX, controls[2].minX)
        let shot = XCTAttachment(data: XCUIScreen.main.screenshot().pngRepresentation,
                                 uniformTypeIdentifier: "public.png")
        shot.name = "fixture-" + mode + "-" + state + ".png"
        shot.lifetime = .keepAlways
        add(shot)
      }
      waitFor("Ready")
      capture("recording", "Pause")
      control("Open note").tap()
      waitFor("Opened note")
      control("Pause").tap()
      waitFor("Paused")
      capture("paused", "Resume")
      control("Resume").tap()
      waitFor("Resumed")
      control("End").tap()
      waitFor("Ended")
      app.terminate()
    }
  }
}
