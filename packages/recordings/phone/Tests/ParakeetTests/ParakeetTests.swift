import AVFoundation
import XCTest
@testable import Parakeet

final class ParakeetTests: XCTestCase {
  // SPEECH is a 16 kHz mono file the workflow makes with `say`. It downloads the real model.
  func testHearsASentence() throws {
    let path = try XCTUnwrap(ProcessInfo.processInfo.environment["SPEECH"])
    let file = try AVAudioFile(forReading: URL(fileURLWithPath: path))
    let buffer = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: file.processingFormat,
                                                frameCapacity: AVAudioFrameCount(file.length)))
    try file.read(into: buffer)
    let samples = try XCTUnwrap(buffer.floatChannelData?[0])
    let count = Int(buffer.frameLength)

    XCTAssertTrue(Parakeet.supported)
    XCTAssertNil(Parakeet.decode(samples, count), "a missing model must leave the piece to Apple's recognizer")
    let end = Date().addingTimeInterval(600)
    while Parakeet.state != .ready, Date() < end { Thread.sleep(forTimeInterval: 1) }
    XCTAssertEqual(Parakeet.state, .ready)

    var text: String?
    for _ in 0..<5 where text == nil {
      let began = Date()
      text = Parakeet.decode(samples, count)
      print("decoded in \(Date().timeIntervalSince(began)) s: \(text ?? "nothing")")
    }
    XCTAssertTrue(try XCTUnwrap(text).lowercased().contains("monday"))

    Parakeet.turn(on: false)
    XCTAssertEqual(Parakeet.state, .off)
    XCTAssertNil(Parakeet.decode(samples, count))
    Parakeet.turn(on: true)
  }

  func testLeavesOtherLanguagesToApple() {
    XCTAssertTrue(Parakeet.speaks("en"))
    XCTAssertFalse(Parakeet.speaks("ja"))
    XCTAssertFalse(Parakeet.speaks(""))
  }
}
