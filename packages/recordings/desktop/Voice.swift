import AppKit
import AVFoundation
import Speech

// Resolve only the signed library in our own application bundle. Loading the
// app, checking capability or opening the menu never downloads a model.
enum Voice {
  typealias Status = @convention(c) () -> Int32
  typealias Select = @convention(c) (Int32) -> Void
  typealias Run = @convention(c) (UnsafePointer<Float>, Int32, Int32) -> UnsafeMutablePointer<CChar>?
  static let library: UnsafeMutableRawPointer? = {
    guard #available(macOS 14, *), let folder = Bundle.main.privateFrameworksURL else { return nil }
    return dlopen(folder.appendingPathComponent("libContextASR.dylib").path, RTLD_LOCAL | RTLD_NOW)
  }()
  static let key = "ContextVoiceModel"
  static var choice: Int32 {
    if let saved = UserDefaults.standard.object(forKey: key) as? NSNumber { return saved.int32Value }
    let language = Locale.current.languageCode ?? ""
    return "bg hr cs da nl en et fi fr de el hu it lv lt mt pl pt ro sk sl es sv ru uk".split(separator: " ").contains(Substring(language)) ? 3 : 0
  }
  static var status: Int32 {
    guard let library, let fn = dlsym(library, "context_asr_status") else { return -3 }
    return unsafeBitCast(fn, to: Status.self)()
  }
  static func warm() {
    guard let library, let fn = dlsym(library, "context_asr_select") else { return }
    unsafeBitCast(fn, to: Select.self)(choice)
  }
  static func decode(_ samples: UnsafePointer<Float>, _ count: Int, preview: Bool) -> String? {
    guard status > 0, count >= 4000, let library, let fn = dlsym(library, "context_asr_run"),
          let result = unsafeBitCast(fn, to: Run.self)(samples, Int32(count), preview ? 1 : 0)
    else { return nil }
    defer { free(result) }
    return String(cString: result)
  }
}

@_cdecl("context_voice_options")
public func voiceOptions() {
  DispatchQueue.main.async {
    NSApp.activate(ignoringOtherApps: true)
    let alert = NSAlert()
    alert.messageText = "Voice model"
    let status = Voice.status
    if status == -3 {
      alert.informativeText = "Meetings and Dictate use Apple Speech. Parakeet needs an Apple silicon Mac with macOS 14 or later."
      alert.addButton(withTitle: "OK")
      alert.runModal()
      return
    }
    let state = status == -1 ? "Downloading or preparing Parakeet…" : status == -2 ? "Download failed. Choose a model to retry." :
      status > 0 ? "Parakeet v\(status) loaded." : Voice.choice == 0 ? "Apple Speech selected." : "Parakeet v\(Voice.choice) will download on first use."
    alert.informativeText = state + "\n\nMeetings and Dictate use Apple Speech until the model is ready. Parakeet downloads once per model (up to about 1.2 GB each). Audio stays on this Mac for local transcription."
    alert.addButton(withTitle: "Done")
    if status != -1 {
      alert.addButton(withTitle: "Multilingual · Parakeet v3")
      alert.addButton(withTitle: "English · Parakeet v2")
      alert.addButton(withTitle: "Use Apple Speech")
    }
    let selected = alert.runModal().rawValue - NSApplication.ModalResponse.alertFirstButtonReturn.rawValue
    guard (1...3).contains(selected) else { return }
    UserDefaults.standard.set([0, 3, 2, 0][selected], forKey: Voice.key)
    Voice.warm()
  }
}

@_cdecl("context_asr_ready")
public func asrReady() -> Int32 { Voice.status > 0 ? 1 : 0 }

@_cdecl("context_speech_preview")
public func preview(_ bytes: UnsafePointer<UInt8>, _ count: Int) -> UnsafeMutablePointer<CChar>? {
  guard SFSpeechRecognizer.authorizationStatus() == .authorized, Voice.status > 0,
        let buffer = MeetingSpeech.pcm(Data(bytes: bytes, count: count)),
        buffer.format.sampleRate == 16000, let samples = buffer.floatChannelData?[0],
        let text = Voice.decode(samples, Int(buffer.frameLength), preview: true) else { return nil }
  return strdup(text)
}

// A bounded copy of the existing dictation tap. No second microphone,
// temporary audio file or network fallback. Apple supplies the live draft.
final class DraftSamples {
  private let lock = NSLock()
  private var pcm = [Float]()
  private var rate = 0.0
  private var invalid = false

  func append(_ buffer: AVAudioPCMBuffer) {
    lock.lock()
    defer { lock.unlock() }
    let hz = buffer.format.sampleRate
    guard !invalid, rate == 0 || rate == hz, hz >= 8000, hz <= 96000,
          let data = buffer.floatChannelData?[0], !buffer.format.isInterleaved,
          pcm.count + Int(buffer.frameLength) <= Int(hz * 182)
    else { invalid = true; return }
    rate = hz
    pcm.append(contentsOf: UnsafeBufferPointer(start: data, count: Int(buffer.frameLength)))
  }

  func finalText() -> String? {
    lock.lock()
    defer { lock.unlock() }
    guard !invalid, !pcm.isEmpty,
          let format = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 1),
          let target = AVAudioFormat(standardFormatWithSampleRate: 16000, channels: 1),
          let converter = AVAudioConverter(from: format, to: target),
          let source = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: UInt32(pcm.count)),
          let output = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: UInt32(Double(pcm.count) * 16000 / rate) + 1024)
    else { return nil }
    source.frameLength = UInt32(pcm.count)
    pcm.withUnsafeBufferPointer { source.floatChannelData![0].update(from: $0.baseAddress!, count: pcm.count) }
    var supplied = false
    let result = converter.convert(to: output, error: nil) { _, status in
      if supplied { status.pointee = .endOfStream; return nil }
      supplied = true
      status.pointee = .haveData
      return source
    }
    guard result != .error, let samples = output.floatChannelData?[0] else { return nil }
    return Voice.decode(samples, Int(output.frameLength), preview: false)
  }
}
