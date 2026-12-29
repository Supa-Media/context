import AVFoundation
import Foundation
import Speech

// Built into both the Expo host and the macOS recorder. No URL request, temp
// file or server recognition. Only a final result can retire a queued slice.
enum MeetingSpeech {
  static func available() -> Bool {
    guard Bundle.main.object(forInfoDictionaryKey: "NSSpeechRecognitionUsageDescription") != nil,
          let recognizer = SFSpeechRecognizer(), recognizer.supportsOnDeviceRecognition else { return false }
    switch SFSpeechRecognizer.authorizationStatus() {
    case .authorized, .notDetermined: return true
    default: return false
    }
  }

  static func authorize(_ done: @escaping (Bool) -> Void) {
    guard available() else { done(false); return }
    SFSpeechRecognizer.requestAuthorization { done($0 == .authorized) }
  }

  private static let queue = DispatchQueue(label: "lc.context.meeting-speech", qos: .userInitiated)

  static func recognize(_ data: Data, completion: @escaping (String?) -> Void) {
    queue.async {
      guard SFSpeechRecognizer.authorizationStatus() == .authorized,
            let recognizer = SFSpeechRecognizer(), recognizer.supportsOnDeviceRecognition,
            let buffer = pcm(data) else { completion(nil); return }
      let request = SFSpeechAudioBufferRecognitionRequest()
      request.requiresOnDeviceRecognition = true
      request.shouldReportPartialResults = false
      request.taskHint = .dictation
      let answer = SpeechAnswer()
      let task = recognizer.recognitionTask(with: request) { result, error in
        if let result = result, result.isFinal {
          answer.finish(result.bestTranscription.formattedString)
        } else if let error = error as NSError? {
          // Apple's explicit no-speech result. Service errors stay queued.
          answer.finish(error.domain == "kAFAssistantErrorDomain" && error.code == 1110 ? "" : nil)
        }
      }
      request.append(buffer)
      request.endAudio()
      if answer.signal.wait(timeout: .now() + 15) == .timedOut {
        task.cancel()
        completion(nil)
      } else {
        completion(answer.text)
      }
    }
  }

  // Both capture paths produce canonical 44-byte PCM WAV headers.
  static func pcm(_ data: Data) -> AVAudioPCMBuffer? {
    guard data.count > 44, data.count < 16_000_000,
          data.prefix(4) == Data("RIFF".utf8), data[8..<12] == Data("WAVE".utf8),
          data[36..<40] == Data("data".utf8), data[20] == 1, data[34] == 16 else { return nil }
    let channels = UInt32(data[22])
    let rate = data[24..<28].reversed().reduce(0) { $0 * 256 + Int($1) }
    guard (1...2).contains(channels), (8000...96000).contains(rate),
          (data.count - 44) % (2 * Int(channels)) == 0,
          let format = AVAudioFormat(standardFormatWithSampleRate: Double(rate), channels: 1)
    else { return nil }
    let count = UInt32(data.count - 44) / (2 * channels)
    guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: count),
          let samples = buffer.floatChannelData?[0] else { return nil }
    buffer.frameLength = count
    for i in 0..<Int(count) {
      let offset = 44 + i * 2 * Int(channels)
      let value = UInt16(data[offset]) | (UInt16(data[offset + 1]) << 8)
      samples[i] = Float(Int16(bitPattern: value)) / 32768
    }
    return buffer
  }
}

private final class SpeechAnswer {
  let signal = DispatchSemaphore(value: 0)
  private let lock = NSLock()
  private var finished = false
  private(set) var text: String?
  func finish(_ value: String?) {
    lock.lock()
    defer { lock.unlock() }
    guard !finished else { return }
    finished = true
    text = value
    signal.signal()
  }
}

#if os(macOS)
@_cdecl("context_speech_ready")
public func speechReady() -> Int32 { MeetingSpeech.available() ? 1 : 0 }

// Rust invokes these blocking entry points only on worker threads.
@_cdecl("context_speech_authorize")
public func speechAuthorize() -> Int32 {
  let answer = SpeechAnswer()
  MeetingSpeech.authorize { answer.finish($0 ? "yes" : nil) }
  guard answer.signal.wait(timeout: .now() + 90) == .success else { return 0 }
  return answer.text == nil ? 0 : 1
}

@_cdecl("context_speech_decode")
public func speechDecode(_ bytes: UnsafePointer<UInt8>, _ count: Int) -> UnsafeMutablePointer<CChar>? {
  let answer = SpeechAnswer()
  MeetingSpeech.recognize(Data(bytes: bytes, count: count)) { answer.finish($0) }
  guard answer.signal.wait(timeout: .now() + 60) == .success, let text = answer.text else { return nil }
  return strdup(text)
}
#endif
