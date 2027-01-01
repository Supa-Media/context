import AVFoundation
import Foundation
import Speech

// Built into both the Expo host and the macOS recorder. No URL request, temp
// file or server recognition. Only a final result can retire a queued slice.
enum MeetingSpeech {
  // Swift 6.2 ships with the first SDK containing SpeechAnalyzer. Keep
  // older builds and unsupported devices on the original local recognizer.
  static func prepare() {
    #if os(iOS)
    // Only for somebody who has already let this phone turn speech into words.
    if SFSpeechRecognizer.authorizationStatus() == .authorized { Parakeet.fetch() }
    #endif
    #if compiler(>=6.2)
    if #available(iOS 26, macOS 26, *) {
      guard Bundle.main.object(forInfoDictionaryKey: "NSSpeechRecognitionUsageDescription") != nil,
            [.authorized, .notDetermined].contains(SFSpeechRecognizer.authorizationStatus()) else { return }
      AppleModel.prepare()
    }
    #endif
  }

  static var prepared: Bool {
    #if compiler(>=6.2)
    if #available(iOS 26, macOS 26, *) { return AppleModel.locale != nil }
    #endif
    return false
  }

  static func available() -> Bool {
    prepare()
    guard Bundle.main.object(forInfoDictionaryKey: "NSSpeechRecognitionUsageDescription") != nil,
          prepared || SFSpeechRecognizer()?.supportsOnDeviceRecognition == true else { return false }
    switch SFSpeechRecognizer.authorizationStatus() {
    case .authorized, .notDetermined: return true
    default: return false
    }
  }

  static func authorize(_ done: @escaping (Bool) -> Void) {
    guard available() else { done(false); return }
    SFSpeechRecognizer.requestAuthorization { status in
      #if os(macOS)
      if status == .authorized { Voice.warm() }
      #else
      if status == .authorized { Parakeet.warm() }
      #endif
      done(status == .authorized)
    }
  }

  private static let queue = DispatchQueue(label: "lc.context.meeting-speech", qos: .userInitiated)

  static func recognize(_ data: Data, completion: @escaping (String?) -> Void) {
    queue.async {
      guard SFSpeechRecognizer.authorizationStatus() == .authorized,
            let buffer = pcm(data) else { completion(nil); return }
      #if os(macOS)
      if buffer.format.sampleRate == 16000, let samples = buffer.floatChannelData?[0],
         let text = Voice.decode(samples, Int(buffer.frameLength), preview: false) {
        completion(text)
        return
      }
      #else
      if buffer.format.sampleRate == 16000, let samples = buffer.floatChannelData?[0],
         let text = Parakeet.decode(samples, Int(buffer.frameLength)) {
        completion(text)
        return
      }
      #endif
      #if compiler(>=6.2)
      if #available(iOS 26, macOS 26, *), let language = AppleModel.locale,
         let text = AppleModel.recognize(buffer, locale: language) {
        completion(text)
        return
      }
      #endif
      guard let recognizer = SFSpeechRecognizer(), recognizer.supportsOnDeviceRecognition
      else { completion(nil); return }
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

#if compiler(>=6.2)
@available(iOS 26, macOS 26, *)
private enum AppleModel {
  private static let lock = NSLock()
  private static var ready: Locale?
  private static var loading = false
  private static var tried: Date?
  static var locale: Locale? { lock.withLock { ready } }

  static func prepare() {
    guard lock.withLock({
      if loading || ready != nil || (tried?.timeIntervalSinceNow ?? -301) > -300 { return false }
      loading = true
      tried = Date()
      return true
    }) else { return }
    Task.detached(priority: .background) {
      defer { lock.withLock { loading = false } }
      guard SpeechTranscriber.isAvailable,
            let language = await SpeechTranscriber.supportedLocale(equivalentTo: .current) else { return }
      let module = SpeechTranscriber(locale: language, preset: .transcription)
      do {
        if let request = try await AssetInventory.assetInstallationRequest(supporting: [module]) {
          try await request.downloadAndInstall()
        }
        guard await SpeechTranscriber.installedLocales.contains(language) else { return }
        lock.withLock { ready = language }
      } catch {
        // An offline launch can try again at a later capability check.
      }
    }
  }

  // Runs only on the existing serial recognition queue. The audio remains
  // in the spool while analysis is in flight or the model is unavailable.
  static func recognize(_ buffer: AVAudioPCMBuffer, locale: Locale) -> String? {
    let answer = SpeechAnswer()
    let task = Task.detached(priority: .userInitiated) {
      let module = SpeechTranscriber(locale: locale, preset: .transcription)
      let analyzer = SpeechAnalyzer(modules: [module])
      do {
        guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [module]),
              let audio = convert(buffer, to: format) else { answer.finish(nil); return }
        let input = AsyncStream<AnalyzerInput> { continuation in
          continuation.yield(AnalyzerInput(buffer: audio))
          continuation.finish()
        }
        async let transcript = collect(module)
        _ = try await analyzer.analyzeSequence(input)
        try await analyzer.finalizeAndFinishThroughEndOfInput()
        // No final result is inconclusive. Let the on-device recognizer
        // distinguish explicit silence from an unavailable model.
        let finalText = try await transcript
        answer.finish(finalText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : finalText)
      } catch {
        await analyzer.cancelAndFinishNow()
        lock.withLock { ready = nil }
        answer.finish(nil)
      }
    }
    if answer.signal.wait(timeout: .now() + 15) == .timedOut {
      task.cancel()
      return nil
    }
    return answer.text
  }

  private static func collect(_ module: SpeechTranscriber) async throws -> String {
    var text = ""
    for try await result in module.results where result.isFinal {
      text += String(result.text.characters)
    }
    return text
  }

  private static func convert(_ source: AVAudioPCMBuffer, to format: AVAudioFormat) -> AVAudioPCMBuffer? {
    if source.format == format { return source }
    let frames = ceil(Double(source.frameLength) * format.sampleRate / source.format.sampleRate)
    guard let converter = AVAudioConverter(from: source.format, to: format),
          let output = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frames) + 128)
    else { return nil }
    var supplied = false
    let status = converter.convert(to: output, error: nil) { _, flag in
      if supplied { flag.pointee = .endOfStream; return nil }
      supplied = true
      flag.pointee = .haveData
      return source
    }
    return status != .error && output.frameLength > 0 ? output : nil
  }
}
#endif

private final class SpeechAnswer: @unchecked Sendable {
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
