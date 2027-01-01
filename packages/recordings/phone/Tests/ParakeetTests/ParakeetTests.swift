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
    while [.missing, .downloading, .loading].contains(Parakeet.state), Date() < end { Thread.sleep(forTimeInterval: 1) }
    XCTAssertEqual(Parakeet.state, .ready)

    let began = Date()
    let text = Parakeet.decode(samples, count)
    print("decoded in \(Date().timeIntervalSince(began)) s: \(text ?? "nothing")")
    XCTAssertTrue(try XCTUnwrap(text).lowercased().contains("monday"))
    let silence = [Float](repeating: 0, count: 80000)
    XCTAssertNil(Parakeet.decode(silence, silence.count), "silence is Apple's to judge, or a missed word is deleted")

    // Short recordings load it again and again. That is not a failure.
    for _ in 0..<4 {
      Parakeet.unload()
      Parakeet.warm()
      while Parakeet.state == .loading { Thread.sleep(forTimeInterval: 0.5) }
      XCTAssertEqual(Parakeet.state, .ready)
    }

    Parakeet.turn(on: false)
    XCTAssertEqual(Parakeet.state, .off)
    XCTAssertNil(Parakeet.decode(samples, count))
    Parakeet.turn(on: true)
    XCTAssertEqual(Parakeet.state, .missing, "turning it off gives the phone its space back")
  }

  func testAnEmptyAnswerIsNoAnswer() {
    XCTAssertNil(Parakeet.words(" \n"))
    XCTAssertEqual(Parakeet.words(" Hello. "), "Hello.")
  }

  func testLeavesOtherLanguagesToApple() {
    XCTAssertTrue(Parakeet.speaks("en"))
    XCTAssertFalse(Parakeet.speaks("ja"))
    XCTAssertFalse(Parakeet.speaks(""))
  }
}
