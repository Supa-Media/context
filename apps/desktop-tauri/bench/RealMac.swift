// Times two installed apps on a person's own Mac, in turn, from outside both.
// Nothing here needs sudo, and the only pixels read are the app's own window.
//   realmac <new folder> <runs> <name>=<app path> <name>=<app path>
// Each app gets its own empty data folder inside <new folder>, so a real
// sign-in or offline copy is never opened. Prints one JSON line per launch.
// `realmac check` says whether macOS lets this program see windows, and
// `realmac ask` has macOS ask the person.
import AppKit
import CoreMedia
import ScreenCaptureKit

let width = 960, height = 600
func now() -> Double { Date().timeIntervalSince1970 * 1000 }
func say(_ values: [String: Any]) {
  let data = try! JSONSerialization.data(withJSONObject: values, options: [.sortedKeys])
  print(String(data: data, encoding: .utf8)!); fflush(stdout)
}

/// macOS's own note of which app a helper process works for.
typealias Responsible = @convention(c) (pid_t) -> pid_t
let responsible = unsafeBitCast(dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_get_pid_responsible_for_pid"), to: Responsible.self)

/// Activity Monitor's "Memory" figure for the app and every helper of its own.
func memory(of app: pid_t) -> (mb: Int, parts: [String: Int], unread: Int) {
  var pids = [pid_t](repeating: 0, count: 8192)
  let count = Int(proc_listallpids(&pids, Int32(pids.count * MemoryLayout<pid_t>.size)))
  var total = 0.0, unread = 0, parts: [String: Int] = [:]
  for pid in pids.prefix(count) where pid > 0 && responsible(pid) == app {
    var usage = rusage_info_v4()
    let read = withUnsafeMutablePointer(to: &usage) {
      $0.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) { proc_pid_rusage(pid, RUSAGE_INFO_V4, $0) }
    }
    guard read == 0 else { unread += 1; continue }
    var name = [CChar](repeating: 0, count: 256)
    proc_name(pid, &name, 256)
    let mb = Double(usage.ri_phys_footprint) / 1_048_576
    total += mb
    parts["\(String(cString: name)) \(pid)"] = Int(mb.rounded())
  }
  return (Int(total.rounded()), parts, unread)
}

/// The app's first normal window, and when it came.
func window(of pid: pid_t, by deadline: Double) -> (id: CGWindowID, at: Double)? {
  while now() < deadline {
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    for one in list where one[kCGWindowOwnerPID as String] as? Int32 == pid && one[kCGWindowLayer as String] as? Int == 0 {
      let bounds = one[kCGWindowBounds as String] as? [String: Any] ?? [:]
      if (bounds["Width"] as? Double ?? 0) > 300, (bounds["Height"] as? Double ?? 0) > 200, let id = one[kCGWindowNumber as String] as? UInt32 {
        return (id, now())
      }
    }
    usleep(4000)
  }
  return nil
}

struct Shot { let at: Double; let gray: [UInt8] }
final class Frames: NSObject, SCStreamOutput {
  let draw = CIContext()
  let lock = NSLock()
  private var kept: [Shot] = []
  var shots: [Shot] { lock.lock(); defer { lock.unlock() }; return kept }
  func stream(_ stream: SCStream, didOutputSampleBuffer buffer: CMSampleBuffer, of type: SCStreamOutputType) {
    let at = now()
    guard let pixels = buffer.imageBuffer else { return }
    let image = CIImage(cvPixelBuffer: pixels)
    guard let made = draw.createCGImage(image, from: image.extent) else { return }
    var bytes = [UInt8](repeating: 0, count: width * height)
    bytes.withUnsafeMutableBytes { space in
      let context = CGContext(data: space.baseAddress, width: width, height: height, bitsPerComponent: 8,
                              bytesPerRow: width, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: 0)!
      context.draw(made, in: CGRect(x: 0, y: 0, width: width, height: height))
    }
    lock.lock(); kept.append(Shot(at: at, gray: bytes)); lock.unlock()
  }
}
func differing(_ a: Shot, _ b: Shot) -> Int {
  var count = 0
  for i in 0..<(width * height) where abs(Int(a.gray[i]) - Int(b.gray[i])) > 24 { count += 1 }
  return count
}
func save(_ shot: Shot, to file: URL) {
  var bytes = shot.gray
  let context = CGContext(data: &bytes, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width,
                          space: CGColorSpaceCreateDeviceGray(), bitmapInfo: 0)!
  try? NSBitmapImageRep(cgImage: context.makeImage()!).representation(using: .png, properties: [:])?.write(to: file)
}

func launch(_ name: String, _ app: URL, _ n: Int, in folder: URL) async throws -> [String: Any] {
  let how = NSWorkspace.OpenConfiguration()
  // A second copy beside a Context that is already open, never that one brought forward.
  how.createsNewApplicationInstance = true
  how.addsToRecentItems = false
  how.arguments = ["--user-data-dir=\(folder.appendingPathComponent("\(name)-data").path)"]
  if name == "rust" { how.arguments.append("--fake-signals") } else { how.arguments.append("--use-mock-keychain") }
  let started = now()
  async let opening = NSWorkspace.shared.openApplication(at: app, configuration: how)
  let running = try await opening
  let pid = running.processIdentifier
  guard running.bundleURL?.standardizedFileURL.path == app.standardizedFileURL.path else {
    // Not ours, so not ours to close either.
    throw NSError(domain: "realmac: macOS opened a different copy of \(name)", code: 1)
  }
  func close() async {
    running.terminate()
    for _ in 0..<30 where !running.isTerminated { try? await Task.sleep(nanoseconds: 100_000_000) }
    if !running.isTerminated { kill(pid, SIGKILL) }
    // Long enough for the helpers to go, so the next launch is not slowed by this one.
    try? await Task.sleep(nanoseconds: 4_000_000_000)
  }
  guard let seen = window(of: pid, by: started + 30_000) else { await close(); throw NSError(domain: "realmac: no window from \(name)", code: 2) }
  let frames = Frames()
  var live: SCStream?
  do {
    let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
    guard let mine = content.windows.first(where: { $0.windowID == seen.id }) else { throw NSError(domain: "realmac: the window went away", code: 3) }
    let config = SCStreamConfiguration()
    config.width = width; config.height = height; config.showsCursor = false
    config.minimumFrameInterval = CMTime(value: 1, timescale: 60)
    let stream = SCStream(filter: SCContentFilter(desktopIndependentWindow: mine), configuration: config, delegate: nil)
    try stream.addStreamOutput(frames, type: .screen, sampleHandlerQueue: DispatchQueue(label: "frames"))
    try await stream.startCapture()
    live = stream
  } catch { await close(); throw error }
  let watching = now()
  // The first launch fetches the console, and keeps it for the next.
  try await Task.sleep(nanoseconds: UInt64((n == 0 ? 25.0 : 9.0) * 1e9))
  let front = NSWorkspace.shared.frontmostApplication?.processIdentifier == pid
  let used = memory(of: pid)
  try? await live?.stopCapture()
  await close()
  let shots = frames.shots
  guard let last = shots.last else { throw NSError(domain: "realmac: no picture of \(name)", code: 4) }
  // A blinking caret is a few pixels. A line of words is hundreds.
  let before = shots.lastIndex { differing($0, last) > 120 }
  let settled = before.map { shots[min($0 + 1, shots.count - 1)] } ?? shots[0]
  save(last, to: folder.appendingPathComponent("\(name)-\(n)-last.png"))
  save(settled, to: folder.appendingPathComponent("\(name)-\(n)-settled.png"))
  return ["app": name, "n": n, "window": Int(seen.at - started), "finished": Int(settled.at - started), "watching": Int(watching - started),
          // Finished before the first look, so the time is only "no later than".
          "tooSoon": before == nil, "frames": shots.count, "front": front, "memoryMB": used.mb, "parts": used.parts, "unread": used.unread]
}

func middle(_ list: [Int]) -> Int { let s = list.sorted(); return s.isEmpty ? -1 : s[s.count / 2] }

let words = Array(CommandLine.arguments.dropFirst())
if words.first == "check" { say(["canSeeWindows": CGPreflightScreenCaptureAccess()]); exit(0) }
if words.first == "ask" { say(["canSeeWindows": CGRequestScreenCaptureAccess()]); exit(0) }
guard words.count >= 3, let runs = Int(words[1]) else { print("realmac <new folder> <runs> <name>=<app>..."); exit(2) }
let folder = URL(fileURLWithPath: words[0]).standardizedFileURL
// Only ever a folder this program made, so nobody's data can be in it.
do { try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false) } catch { print("give a folder that does not exist yet"); exit(2) }
let apps = words.dropFirst(2).map { word -> (String, URL) in
  let half = word.split(separator: "=", maxSplits: 1).map(String.init)
  return (half[0], URL(fileURLWithPath: half[1]))
}
Task {
  var all: [[String: Any]] = []
  for n in 0..<runs {
    // Turn about, and who goes first changes too.
    for (name, app) in n % 2 == 0 ? apps : apps.reversed() {
      do { let one = try await launch(name, app, n, in: folder); all.append(one); say(one) } catch { say(["app": name, "n": n, "error": "\(error)"]) }
    }
  }
  for (name, _) in apps {
    let later = all.filter { $0["app"] as? String == name && ($0["n"] as! Int) > 0 }
    let pick = { (key: String) in later.map { $0[key] as! Int } }
    say(["typical": name, "launches": later.count, "window": middle(pick("window")), "finished": middle(pick("finished")),
         "finishedAll": pick("finished").sorted(), "memoryMB": middle(pick("memoryMB"))])
  }
  exit(0)
}
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
app.run()
