import FluidAudio
import Foundation
import Network
import UIKit

// The Mac's voice model (../mac/Sources/ContextASR/Model.swift) on an iPhone. Sound never leaves the phone: the only
// request is the model's own download. Whenever it has no answer the caller goes on to Apple's recognizer, so a
// missing, loading or failed model costs quality and never words.
enum Parakeet {
  enum State: String { case unsupported, off, missing, downloading, loading, ready, failed }

  private static let lock = NSLock()
  private static let inference = DispatchSemaphore(value: 1)
  private static var manager: AsrManager?
  private static var busy: State?
  private static var failedAt: Date?
  private static var restUntil = Date.distantPast
  private static var lastUsed = Date.distantPast
  private static var watching = false
  private static let offKey = "ContextVoiceModelOff"
  private static let attemptKey = "ContextVoiceModelAttempts"

  // The files take about 500 MB, and as much again while Core ML prepares them.
  private static let roomNeeded: Int64 = 1_500_000_000
  private static let idle: TimeInterval = 180
  private static let retry: TimeInterval = 300
  private static var folder: URL { AsrModels.defaultCacheDirectory(for: .v3) }

  // Running out of memory would end the recording itself, so phones with 4 GB or less keep Apple's recognizer until
  // one has been measured. They report a little under their size.
  static let supported: Bool = {
    let language = Locale.current.language.languageCode?.identifier ?? ""
    return speaks(language) && ProcessInfo.processInfo.physicalMemory > 5_000_000_000
  }()

  // The languages v3 knows, as on the Mac (../desktop/Voice.swift).
  static func speaks(_ language: String) -> Bool {
    "bg hr cs da nl en et fi fr de el hu it lv lt mt pl pt ro sk sl es sv ru uk".split(separator: " ")
      .contains(Substring(language))
  }

  // An update over the air can turn the model off on a phone it misbehaves on, without a new app.
  static func turn(on: Bool) {
    UserDefaults.standard.set(!on, forKey: offKey)
    UserDefaults.standard.removeObject(forKey: attemptKey)
    if !on { unload() }
  }

  static var state: State {
    guard supported else { return .unsupported }
    if UserDefaults.standard.bool(forKey: offKey) { return .off }
    return lock.withLock {
      if let busy { return busy }
      if manager != nil { return .ready }
      if failedAt != nil { return .failed }
      return AsrModels.modelsExist(at: folder, version: .v3) ? .loading : .missing
    }
  }

  /// Gets the files ahead of a meeting, on Wi-Fi only, and holds nothing in memory.
  static func fetch() { start(load: false) }

  /// Loads the model for a meeting that is starting, getting the files first if they are missing.
  static func warm() { start(load: true) }

  private static func start(load: Bool) {
    guard supported, !UserDefaults.standard.bool(forKey: offKey), attempts < 3 else { return }
    let here = AsrModels.modelsExist(at: folder, version: .v3)
    guard load || !here else { return }
    let claimed = lock.withLock { () -> Bool in
      let now = Date()
      guard busy == nil, manager == nil, now > restUntil,
            failedAt.map({ now.timeIntervalSince($0) > retry }) ?? true else { return false }
      busy = here ? .loading : .downloading
      return true
    }
    guard claimed else { return }
    watch()
    Task.detached(priority: .utility) {
      var loaded: AsrManager?
      var failed = false
      do {
        if !here {
          guard await unmetered(), hasRoom() else { finish(nil, failed: false, wait: true); return }
          // The library compiles what it fetched, so this can end the app for lack of memory as loading can.
          attempts += 1
          _ = try await AsrModels.download(version: .v3)
          attempts = 0
          keepOutOfBackups()
          lock.withLock { busy = .loading }
        }
        if load {
          attempts += 1
          let models = try await AsrModels.load(from: folder, version: .v3)
          let fresh = AsrManager(models: models)
          // The first run is much the slowest. Spend it on silence, not on somebody's words.
          var decoder = try TdtDecoderState()
          _ = try? await fresh.transcribe([Float](repeating: 0, count: 32000), decoderState: &decoder)
          loaded = fresh
        }
      } catch { failed = true }
      // Reached only when the app lived through it. Three deaths in a row stop it until the next update.
      attempts = 0
      finish(loaded, failed: failed, wait: false)
    }
  }

  private static func finish(_ value: AsrManager?, failed: Bool, wait: Bool) {
    lock.withLock {
      let wanted = !UserDefaults.standard.bool(forKey: offKey) && Date() > restUntil
      manager = wanted ? value : nil
      failedAt = failed ? Date() : nil
      if wait { restUntil = Date().addingTimeInterval(retry) }
      lastUsed = Date()
      busy = nil
    }
    if value != nil { expire() }
  }

  /// Words for 16 kHz mono sound, or nil when somebody else should be asked. Never call it on the main thread.
  static func decode(_ samples: UnsafePointer<Float>, _ count: Int) -> String? {
    guard supported, count >= 4000 else { return nil }
    let current = lock.withLock { () -> AsrManager? in
      lastUsed = Date()
      return manager
    }
    guard let current else { warm(); return nil }
    guard inference.wait(timeout: .now() + 5) == .success else { return nil }
    let audio = Array(UnsafeBufferPointer(start: samples, count: count))
    let answer = Answer()
    Task.detached(priority: .userInitiated) {
      defer { inference.signal(); answer.done.signal() }
      do {
        var decoder = try TdtDecoderState()
        answer.text = try await current.transcribe(audio, decoderState: &decoder).text
      } catch { /* The caller still holds the sound. */ }
    }
    guard answer.done.wait(timeout: .now() + 8) == .success else { return nil }
    return answer.text
  }

  private final class Answer: @unchecked Sendable {
    let done = DispatchSemaphore(value: 0)
    var text: String?
  }

  static func unload() { lock.withLock { manager = nil } }

  // A meeting sends a piece at least every ten seconds, silence included, so a quiet model means no meeting.
  private static func expire() {
    DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + idle) {
      let again = lock.withLock { () -> Bool in
        guard manager != nil else { return false }
        if Date().timeIntervalSince(lastUsed) < idle { return true }
        manager = nil
        return false
      }
      if again { expire() }
    }
  }

  private static func watch() {
    guard lock.withLock({ () -> Bool in defer { watching = true }; return !watching }) else { return }
    NotificationCenter.default.addObserver(
      forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: nil
    ) { _ in
      lock.withLock {
        manager = nil
        restUntil = Date().addingTimeInterval(retry)
      }
    }
  }

  // Counted per app version, so an update gets a fresh start.
  private static var version: String {
    Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "0"
  }
  private static var attempts: Int {
    get { (UserDefaults.standard.dictionary(forKey: attemptKey)?[version] as? Int) ?? 0 }
    set { UserDefaults.standard.set([version: newValue], forKey: attemptKey) }
  }

  private static func unmetered() async -> Bool {
    await withCheckedContinuation { continuation in
      let monitor = NWPathMonitor()
      // Resumes once: the handler is cleared before the monitor is cancelled.
      monitor.pathUpdateHandler = { path in
        monitor.pathUpdateHandler = nil
        monitor.cancel()
        continuation.resume(returning: path.status == .satisfied && !path.isExpensive && !path.isConstrained)
      }
      monitor.start(queue: DispatchQueue(label: "lc.context.voice-model-network"))
    }
  }

  private static func hasRoom() -> Bool {
    let home = URL(fileURLWithPath: NSHomeDirectory())
    let free = try? home.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
      .volumeAvailableCapacityForImportantUsage
    return (free ?? nil).map { $0 > roomNeeded } ?? false
  }

  // It can be fetched again, so it has no place in anybody's iCloud backup.
  private static func keepOutOfBackups() {
    var url = folder
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try? url.setResourceValues(values)
  }
}
