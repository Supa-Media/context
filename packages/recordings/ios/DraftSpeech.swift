import Foundation
import AVFoundation
import Speech

// One in-memory utterance. All mutable state lives on the main queue.
// A disappearing webview stops renewing its lease and the tap closes.
final class DraftSpeech {
  private static var active: DraftSpeech?
  private let id: String
  private let engine = AVAudioEngine()
  private let request = SFSpeechAudioBufferRecognitionRequest()
  private var task: SFSpeechRecognitionTask?
  private var recognizer: SFSpeechRecognizer?
  private var tapping = false
  private var stopping = false
  private var state = "opening"
  private var text = ""
  private var seen = ProcessInfo.processInfo.systemUptime
  private var audioSession = false
  #if os(macOS)
  private var samples: DraftSamples?
  private var refining = false
  private var appleEnd: String?
  #endif

  private init(_ id: String) { self.id = id }

  static var supported: Bool {
    MeetingSpeech.available() && SFSpeechRecognizer()?.supportsOnDeviceRecognition == true
  }

  static func command(_ id: String, _ action: String) -> String {
    if !Thread.isMainThread {
      return DispatchQueue.main.sync { command(id, action) }
    }
    if action == "open" {
      guard active == nil else { return reply("no-microphone") }
      guard supported else { return reply("unsupported") }
      let run = DraftSpeech(id)
      active = run
      run.watch()
      run.authorize()
    }
    guard let run = active, run.id == id else { return reply("unreachable") }
    run.seen = ProcessInfo.processInfo.systemUptime
    if action == "cancel" {
      run.release()
      return reply("final")
    }
    if action == "stop", !run.stopping {
      run.stopping = true
      if run.state == "opening" { run.state = "final" }
      run.closeInput()
      #if os(macOS)
      if run.state == "listening" { run.refine() }
      #endif
    }
    let result = reply(run.state, run.text)
    if run.state != "opening" && run.state != "listening" { run.release() }
    return result
  }

  private static func reply(_ state: String, _ text: String = "") -> String {
    let data = try! JSONSerialization.data(withJSONObject: ["state": state, "text": text])
    return String(decoding: data, as: UTF8.self)
  }

  private func watch() {
    DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in
      guard let self = self, Self.active === self else { return }
      if ProcessInfo.processInfo.systemUptime - self.seen > 5 { self.release() }
      else { self.watch() }
    }
  }

  private func authorize() {
    MeetingSpeech.authorize { [weak self] allowed in
      DispatchQueue.main.async {
        guard let self = self, Self.active === self else { return }
        guard allowed else { self.state = "denied"; return }
        AVCaptureDevice.requestAccess(for: .audio) { [weak self] granted in
          DispatchQueue.main.async {
            guard let self = self, Self.active === self else { return }
            if granted { self.begin() } else { self.state = "denied" }
          }
        }
      }
    }
  }

  private func begin() {
    guard let speech = SFSpeechRecognizer(), speech.supportsOnDeviceRecognition,
          speech.isAvailable else { state = "unsupported"; return }
    recognizer = speech
    do {
      #if os(iOS)
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.playAndRecord, mode: .default, options: [.allowBluetooth, .defaultToSpeaker])
      try session.setActive(true)
      audioSession = true
      #endif
      let input = engine.inputNode
      let format = input.outputFormat(forBus: 0)
      guard format.channelCount > 0 && format.sampleRate > 0 else {
        state = "no-microphone"
        closeInput()
        return
      }
      request.requiresOnDeviceRecognition = true
      request.shouldReportPartialResults = true
      request.taskHint = .dictation
      #if os(macOS)
      let audio = Voice.status > 0 ? DraftSamples() : nil
      samples = audio
      #endif
      input.installTap(onBus: 0, bufferSize: 1024, format: format) { [request] buffer, _ in
        request.append(buffer)
        #if os(macOS)
        audio?.append(buffer)
        #endif
      }
      tapping = true
      task = speech.recognitionTask(with: request) { [weak self] result, error in
        DispatchQueue.main.async {
          guard let self = self, Self.active === self, self.state == "listening" else { return }
          if let result = result { self.text = result.bestTranscription.formattedString }
          if result?.isFinal == true { self.state = "final" }
          else if let problem = error as NSError? {
            self.state = problem.domain == "kAFAssistantErrorDomain" && problem.code == 1110 && self.text.isEmpty ? "final" : "unreachable"
          }
          if self.state != "listening" {
            self.closeInput()
            #if os(macOS)
            self.refine()
            if self.refining {
              self.appleEnd = self.state
              self.state = "listening"
            }
            #endif
          }
        }
      }
      try engine.start()
      state = "listening"
    } catch {
      state = "no-microphone"
      closeInput()
    }
  }

  #if os(macOS)
  private func refine() {
    guard let audio = samples else { return }
    samples = nil
    refining = true
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      let result = audio.finalText()
      DispatchQueue.main.async { [weak self] in
        guard let self = self, Self.active === self else { return }
        self.refining = false
        if let text = result, !text.isEmpty {
          self.text = text
          self.state = "final"
        } else if let end = self.appleEnd { self.state = end }
        // Otherwise Apple is still finishing. Its final callback owns completion.
      }
    }
  }
  #endif

  private func closeInput() {
    if tapping {
      engine.stop()
      engine.inputNode.removeTap(onBus: 0)
      tapping = false
      request.endAudio()
    }
    #if os(iOS)
    if audioSession {
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
      audioSession = false
    }
    #endif
  }

  private func release() {
    Self.active = nil
    closeInput()
    task?.cancel()
    task = nil
    text = ""
  }
}

#if os(macOS)
@_cdecl("context_draft_speech")
public func draftSpeech(_ id: UnsafePointer<CChar>, _ action: UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>? {
  strdup(DraftSpeech.command(String(cString: id), String(cString: action)))
}
#endif
