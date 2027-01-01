import FluidAudio
import Foundation
import Network
import UIKit

// The Mac's voice model (../mac/Sources/ContextASR/Model.swift) on an iPhone. Sound never leaves the phone: the only
// request is the model's own download. Whenever it has no answer the caller goes on to Apple's recognizer, so a
// missing, loading or failed model costs quality and never words.
enum Parakeet {
  enum State: String { case unsupported, off, missing, downloading, idle, loading, ready, failed }

  private static let lock = NSLock()
  private static var model: Model?
  // One that didn't answer in time. It clears itself when its work ends, and no second copy is loaded beside it.
  private static weak var slow: Model?
  private static var download: Task<Void, Error>?
  private static var busy: State?
  private static var failedAt: Date?
  private static var restUntil = Date.distantPast
  private static var lastUsed = Date.distantPast
  private static var watching = false
  private static let offKey = "ContextVoiceModelOff"
  private static let attemptKey = "ContextVoiceModelAttempts"
  private static let wantedKey = "ContextVoiceModelWanted"

  // One at a time. Each loaded model has its own turn, so one that hangs can't hold up the next.
  private final class Model: @unchecked Sendable {
    let manager: AsrManager
    let turn = DispatchSemaphore(value: 1)
    init(_ manager: AsrManager) { self.manager = manager }
  }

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

  // For an update over the air to turn the model off on a phone it misbehaves on, without a new app.
  static func turn(on: Bool) {
    UserDefaults.standard.set(!on, forKey: offKey)
    UserDefaults.standard.removeObject(forKey: attemptKey)
    guard !on else { return }
    lock.withLock {
      model = nil
      download?.cancel()
    }
    try? FileManager.default.removeItem(at: folder)
  }

  static var state: State {
    guard supported else { return .unsupported }
    if UserDefaults.standard.bool(forKey: offKey) { return .off }
    return lock.withLock {
      if let busy { return busy }
      if model != nil { return .ready }
      if failedAt != nil || attempts >= 3 { return .failed }
      return AsrModels.modelsExist(at: folder, version: .v3) ? .idle : .missing
    }
  }

  /// Gets the files ahead of the next meeting for somebody who has had one here, and holds nothing in memory.
  static func fetch() {
    if UserDefaults.standard.bool(forKey: wantedKey) { start(load: false) }
  }

  /// Loads the model for a meeting that is starting, getting the files first if they are missing.
  static func warm() {
    UserDefaults.standard.set(true, forKey: wantedKey)
    start(load: true)
  }

  private static func start(load: Bool) {
    guard supported, !UserDefaults.standard.bool(forKey: offKey), attempts < 3 else { return }
    let here = AsrModels.modelsExist(at: folder, version: .v3)
    guard load || !here else { return }
    let claimed = lock.withLock { () -> Bool in
      let now = Date()
      guard busy == nil, model == nil, slow == nil, now > restUntil,
            failedAt.map({ now.timeIntervalSince($0) > retry }) ?? true else { return false }
      busy = here ? .loading : .downloading
      return true
    }
    guard claimed else { return }
    watch()
    Task.detached(priority: .utility) {
      if !here {
        // Leaving Wi-Fi or the app stops it. The next try goes on from the part it has.
        guard await free(), hasRoom(), await getFiles() else { finish(nil, failed: false, wait: true); return }
      }
      guard load else { finish(nil, failed: false, wait: false); return }
      lock.withLock { busy = .loading }
      // Counted before, because loading can end the app for lack of memory, and cleared once it has run. Three in a row
      // that fail or end the app stop it until the next version of the app.
      attempts += 1
      do {
        // Never `load` or `downloadAndLoad`: on a failure those delete the files and fetch them again over any network.
        let manager = AsrManager(models: try AsrModels.loadLocal(from: folder, version: .v3))
        // The first run is much the slowest. Spend it on silence, not on somebody's words.
        var decoder = try TdtDecoderState()
        _ = try? await manager.transcribe([Float](repeating: 0, count: 32000), decoderState: &decoder)
        attempts = 0
        finish(Model(manager), failed: false, wait: false)
      } catch {
        // Once, in case the files themselves are damaged. The next copy comes over Wi-Fi as the first did.
        if attempts == 2 { try? FileManager.default.removeItem(at: folder) }
        finish(nil, failed: true, wait: false)
      }
    }
  }

  private static func finish(_ value: Model?, failed: Bool, wait: Bool) {
    let kept = lock.withLock { () -> Bool in
      let wanted = !UserDefaults.standard.bool(forKey: offKey) && Date() > restUntil
      model = wanted ? value : nil
      failedAt = failed ? Date() : nil
      if wait { restUntil = Date().addingTimeInterval(retry) }
      lastUsed = Date()
      busy = nil
      return model != nil
    }
    if kept { expire() }
  }

  /// Words for 16 kHz mono sound, or nil when Apple's recognizer should be asked. Never an empty answer: the model is
  /// known to miss speech it should hear, and an empty answer would delete the sound. Keep it off the main thread.
  static func decode(_ samples: UnsafePointer<Float>, _ count: Int) -> String? {
    guard supported, count >= 4000 else { return nil }
    let current = lock.withLock { () -> Model? in
      lastUsed = Date()
      return model
    }
    guard let current else { warm(); return nil }
    guard current.turn.wait(timeout: .now() + 1) == .success else { rest(slow: current); return nil }
    let audio = Array(UnsafeBufferPointer(start: samples, count: count))
    let answer = Answer()
    Task.detached(priority: .userInitiated) {
      defer { current.turn.signal(); answer.done.signal() }
      do {
        var decoder = try TdtDecoderState()
        answer.text = try await current.manager.transcribe(audio, decoderState: &decoder).text
      } catch { /* The caller still holds the sound. */ }
    }
    // Too slow for a meeting: give the next pieces straight to Apple, or each would wait here and words fall behind.
    guard answer.done.wait(timeout: .now() + 8) == .success else { rest(slow: current); return nil }
    return answer.text.flatMap(words)
  }

  static func words(_ text: String) -> String? {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.isEmpty ? nil : trimmed
  }

  private final class Answer: @unchecked Sendable {
    let done = DispatchSemaphore(value: 0)
    var text: String?
  }

  private static func rest(slow late: Model? = nil) {
    lock.withLock {
      model = nil
      if let late { slow = late }
      restUntil = Date().addingTimeInterval(retry)
    }
  }

  static func unload() { lock.withLock { model = nil } }

  // A meeting sends a piece at least every ten seconds, silence included, so a quiet model means no meeting.
  private static func expire() {
    DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + idle) {
      let again = lock.withLock { () -> Bool in
        guard model != nil else { return false }
        if Date().timeIntervalSince(lastUsed) < idle { return true }
        model = nil
        return false
      }
      if again { expire() }
    }
  }

  private static func watch() {
    guard lock.withLock({ () -> Bool in defer { watching = true }; return !watching }) else { return }
    NotificationCenter.default.addObserver(
      forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: nil
    ) { _ in rest() }
  }

  // Counted per app version, so an update gets a fresh start.
  private static var version: String {
    Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "0"
  }
  private static var attempts: Int {
    get { (UserDefaults.standard.dictionary(forKey: attemptKey)?[version] as? Int) ?? 0 }
    set { UserDefaults.standard.set([version: newValue], forKey: attemptKey) }
  }

  // Wi-Fi by name as well: an iPhone can call 5G neither expensive nor constrained. A cable is a simulator's.
  private static func isFree(_ path: NWPath) -> Bool {
    path.status == .satisfied && !path.isExpensive && !path.isConstrained
      && (path.usesInterfaceType(.wifi) || path.usesInterfaceType(.wiredEthernet))
  }

  private static func free() async -> Bool {
    await withCheckedContinuation { continuation in
      let monitor = NWPathMonitor()
      // Resumes once: the handler is cleared before the monitor is cancelled.
      monitor.pathUpdateHandler = { path in
        monitor.pathUpdateHandler = nil
        monitor.cancel()
        continuation.resume(returning: isFree(path))
      }
      monitor.start(queue: DispatchQueue(label: "lc.context.voice-model-network"))
    }
  }

  // Only the files: nothing is loaded, so an app closed meanwhile counts for nothing.
  private static func getFiles() async -> Bool {
    keepOutOfBackups()
    let work = Task { try await ModelHub.download(.parakeetV3, to: folder.deletingLastPathComponent()) }
    lock.withLock { download = work }
    if UserDefaults.standard.bool(forKey: offKey) { work.cancel() }
    let monitor = NWPathMonitor()
    monitor.pathUpdateHandler = { if !isFree($0) { work.cancel() } }
    monitor.start(queue: DispatchQueue(label: "lc.context.voice-model-network"))
    defer {
      monitor.cancel()
      lock.withLock { download = nil }
    }
    guard (try? await work.value) != nil else { return false }
    return AsrModels.modelsExist(at: folder, version: .v3)
  }

  private static func hasRoom() -> Bool {
    let home = URL(fileURLWithPath: NSHomeDirectory())
    let free = try? home.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
      .volumeAvailableCapacityForImportantUsage
    return (free ?? nil).map { $0 > roomNeeded } ?? false
  }

  // It can be fetched again, so neither it nor a part of it has a place in anybody's iCloud backup.
  private static func keepOutOfBackups() {
    var url = folder.deletingLastPathComponent()
    try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try? url.setResourceValues(values)
  }
}
