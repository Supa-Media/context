import Foundation
import FluidAudio

// Only this library requires macOS 14. The host can still launch on 13.
// Never share decoder history between microphones, sessions or draft revisions.
private final class Model {
  static let shared = Model()
  let lock = NSLock()
  let inference = DispatchSemaphore(value: 1)
  var selected = 0
  var loading = false
  var manager: AsrManager?
  var failed = false

  func select(_ version: Int) {
    lock.lock()
    defer { lock.unlock() }
    guard !loading, selected != version || failed else { return }
    selected = version
    manager = nil
    failed = false
    guard version != 0 else { return }
    loading = true
    Task.detached {
      do {
        let models = try await AsrModels.downloadAndLoad(version: version == 2 ? .v2 : .v3)
        self.loaded(AsrManager(models: models))
      } catch { self.loaded(nil) }
    }
  }

  func loaded(_ value: AsrManager?) {
    lock.lock()
    manager = value
    failed = value == nil
    loading = false
    lock.unlock()
  }
}

@_cdecl("context_asr_select")
public func selectModel(_ version: Int32) { Model.shared.select(Int(version)) }

@_cdecl("context_asr_status")
public func status() -> Int32 {
  let model = Model.shared
  model.lock.lock()
  defer { model.lock.unlock() }
  return model.loading ? -1 : model.failed ? -2 : Int32(model.selected)
}

private final class ResultBox {
  let done = DispatchSemaphore(value: 0)
  var text: String?
}

@_cdecl("context_asr_run")
public func recognize(_ pcm: UnsafePointer<Float>, _ count: Int32, _ preview: Int32) -> UnsafeMutablePointer<CChar>? {
  let model = Model.shared
  model.lock.lock()
  let current = model.manager
  model.lock.unlock()
  guard let current, count > 0,
        model.inference.wait(timeout: .now() + (preview == 1 ? 0 : 5)) == .success else { return nil }
  let samples = Array(UnsafeBufferPointer(start: pcm, count: Int(count)))
  let box = ResultBox()
  Task.detached {
    defer { model.inference.signal(); box.done.signal() }
    do {
      var state = try TdtDecoderState()
      box.text = try await current.transcribe(samples, decoderState: &state).text
    } catch { /* The host retains the local audio for its fallback. */ }
  }
  guard box.done.wait(timeout: .now() + (preview == 1 ? 1 : 8)) == .success,
        let text = box.text else { return nil }
  return strdup(text)
}
