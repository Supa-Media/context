// Times two installed apps on a person's own Mac, in turn, from outside both.
// Nothing here needs sudo, and the only pixels read are the app's own window.
//   realmac <new folder> <runs> <name>=<app path> <name>=<app path>
// Each app gets its own empty data folder inside <new folder>, so a real
// sign-in or offline copy is never opened. Prints one JSON line per launch.
//   realmac open <new folder> <name>=<app path>...
// opens both and leaves them open, for the person to sign in to each copy.
//   realmac again <that folder> <runs> <name>=<app path>...
// times those signed-in copies. It saves no picture of a page, because it would
// be of the person's notes: only crops of the app's own words, to see its font.
// `realmac check` says whether macOS lets this program see windows, and
// `realmac ask` has macOS ask the person.
import AppKit
import CoreMedia
import ScreenCaptureKit
import Vision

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
    lock.lock()
    if kept.last?.gray != bytes { kept.append(Shot(at: at, gray: bytes)) }
    lock.unlock()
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

/// Words of the app itself, never of a note. Only a crop that reads as exactly
/// one of these is kept.
let own: Set = ["Search", "Home", "Inbox", "Calendar", "Settings", "Files", "Activity", "Continue", "Phone or email"]
func saveOwnWords(of window: SCWindow, name: String, to folder: URL) async {
  let config = SCStreamConfiguration()
  config.width = Int(window.frame.width * 2); config.height = Int(window.frame.height * 2); config.showsCursor = false
  guard let image = try? await SCScreenshotManager.captureImage(contentFilter: SCContentFilter(desktopIndependentWindow: window), configuration: config) else { return }
  let reading = VNRecognizeTextRequest()
  try? VNImageRequestHandler(cgImage: image).perform([reading])
  for found in reading.results ?? [] {
    guard let word = found.topCandidates(1).first?.string, own.contains(word) else { continue }
    let box = VNImageRectForNormalizedRect(found.boundingBox, image.width, image.height)
    let flipped = CGRect(x: box.minX, y: CGFloat(image.height) - box.maxY, width: box.width, height: box.height)
    guard let crop = image.cropping(to: flipped) else { continue }
    try? NSBitmapImageRep(cgImage: crop).representation(using: .png, properties: [:])?
      .write(to: folder.appendingPathComponent("word-\(name)-\(word.replacingOccurrences(of: " ", with: "-")).png"))
  }
}

func start(_ name: String, _ app: URL, in folder: URL) async throws -> NSRunningApplication {
  let how = NSWorkspace.OpenConfiguration()
  // A second copy beside a Context that is already open, never that one brought forward.
  how.createsNewApplicationInstance = true
  how.addsToRecentItems = false
  how.arguments = ["--user-data-dir=\(folder.appendingPathComponent("\(name)-data").path)"]
  if name == "rust" { how.arguments.append("--fake-signals") } else { how.arguments.append("--use-mock-keychain") }
  let running = try await NSWorkspace.shared.openApplication(at: app, configuration: how)
  guard running.bundleURL?.standardizedFileURL.path == app.standardizedFileURL.path else {
    // Not ours, so not ours to close either.
    throw NSError(domain: "realmac: macOS opened a different copy of \(name)", code: 1)
  }
  return running
}

func launch(_ name: String, _ app: URL, _ n: Int, in folder: URL, signedIn: Bool) async throws -> [String: Any] {
  let started = now()
  let running = try await start(name, app, in: folder)
  let pid = running.processIdentifier
  func close() async {
    running.terminate()
    for _ in 0..<30 where !running.isTerminated { try? await Task.sleep(nanoseconds: 100_000_000) }
    if !running.isTerminated { kill(pid, SIGKILL) }
    // Long enough for the helpers to go, so the next launch is not slowed by this one.
    try? await Task.sleep(nanoseconds: 4_000_000_000)
  }
  guard let seen = window(of: pid, by: started + 30_000) else { await close(); throw NSError(domain: "realmac: no window from \(name)", code: 2) }
  let frames = Frames()
  var live: SCStream?, looked: SCWindow?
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
    looked = mine
  } catch { await close(); throw error }
  let watching = now()
  // The first launch fetches the console, and keeps it for the next.
  try await Task.sleep(nanoseconds: UInt64((signedIn ? 14.0 : n == 0 ? 25.0 : 9.0) * 1e9))
  let front = NSWorkspace.shared.frontmostApplication?.processIdentifier == pid
  let used = memory(of: pid)
  try? await live?.stopCapture()
  if n == 0, let looked { await saveOwnWords(of: looked, name: name, to: folder) }
  await close()
  let shots = frames.shots
  guard let last = shots.last else { throw NSError(domain: "realmac: no picture of \(name)", code: 4) }
  // A blinking caret is a few pixels. A line of words is hundreds.
  let before = shots.lastIndex { differing($0, last) > 120 }
  let settled = before.map { shots[min($0 + 1, shots.count - 1)] } ?? shots[0]
  if !signedIn {
    save(last, to: folder.appendingPathComponent("\(name)-\(n)-last.png"))
    save(settled, to: folder.appendingPathComponent("\(name)-\(n)-settled.png"))
  }
  // A signed-in page can go on changing in a corner, so also when all but a
  // fiftieth of it was in place, and what was still to change along the way.
  let far = shots.map { ($0.at, differing($0, last)) }
  let mostly = far.lastIndex { $0.1 > width * height / 50 }.map { far[min($0 + 1, far.count - 1)].0 } ?? far[0].0
  var changes: [[Int]] = []
  for (at, left) in far where changes.last.map({ abs($0[1] - left) > 500 }) ?? true { changes.append([Int(at - started), left]) }
  return ["app": name, "n": n, "window": Int(seen.at - started), "finished": Int(settled.at - started), "mostly": Int(mostly - started), "changes": Array(changes.suffix(40)), "watching": Int(watching - started),
          // Finished before the first look, so the time is only "no later than".
          "tooSoon": before == nil, "frames": shots.count, "front": front, "memoryMB": used.mb, "parts": used.parts, "unread": used.unread]
}

func middle(_ list: [Int]) -> Int { let s = list.sorted(); return s.isEmpty ? -1 : s[s.count / 2] }

let words = Array(CommandLine.arguments.dropFirst())
if words.first == "check" { say(["canSeeWindows": CGPreflightScreenCaptureAccess()]); exit(0) }
if words.first == "ask" { say(["canSeeWindows": CGRequestScreenCaptureAccess()]); exit(0) }
func readApps(_ words: ArraySlice<String>) -> [(String, URL)] {
  words.map { word in
    let half = word.split(separator: "=", maxSplits: 1).map(String.init)
    return (half[0], URL(fileURLWithPath: half[1]))
  }
}
/// Only ever a folder this program made, so nobody's own data can be in it.
let mark = "made-by-realmac"
func newFolder(_ path: String) -> URL {
  let folder = URL(fileURLWithPath: path).standardizedFileURL
  do {
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
    try Data().write(to: folder.appendingPathComponent(mark))
  } catch { print("give a folder that does not exist yet"); exit(2) }
  return folder
}
let usage = "realmac [again] <folder> <runs> <name>=<app>... or realmac open <new folder> <name>=<app>..."
if words.first == "open", words.count >= 3 {
  let folder = newFolder(words[1])
  Task {
    for (name, app) in readApps(words.dropFirst(2)) {
      do { say(["opened": name, "pid": Int(try await start(name, app, in: folder).processIdentifier)]) } catch { say(["app": name, "error": "\(error)"]) }
    }
    exit(0)
  }
  RunLoop.main.run()
}
let signedIn = words.first == "again"
let rest = words.dropFirst(signedIn ? 1 : 0)
guard rest.count >= 3, let path = rest.first, let runs = Int(rest[rest.startIndex + 1]) else { print(usage); exit(2) }
let folder = signedIn ? URL(fileURLWithPath: path).standardizedFileURL : newFolder(path)
guard FileManager.default.fileExists(atPath: folder.appendingPathComponent(mark).path) else { print("not a folder this made"); exit(2) }
let apps = readApps(rest.dropFirst(2))
let open = NSWorkspace.shared.runningApplications.compactMap { $0.bundleURL?.standardizedFileURL.path }
guard !apps.contains(where: { open.contains($0.1.standardizedFileURL.path) }) else { print("close the test copies first"); exit(2) }
Task {
  var all: [[String: Any]] = []
  for n in 0..<runs {
    // Turn about, and who goes first changes too.
    for (name, app) in n % 2 == 0 ? apps : apps.reversed() {
      do { let one = try await launch(name, app, n, in: folder, signedIn: signedIn); all.append(one); say(one) } catch { say(["app": name, "n": n, "error": "\(error)"]) }
    }
  }
  for (name, _) in apps {
    let later = all.filter { $0["app"] as? String == name && ($0["n"] as! Int) > 0 }
    let pick = { (key: String) in later.map { $0[key] as! Int } }
    say(["typical": name, "launches": later.count, "window": middle(pick("window")), "finished": middle(pick("finished")), "mostly": middle(pick("mostly")), "mostlyAll": pick("mostly").sorted(),
         "finishedAll": pick("finished").sorted(), "memoryMB": middle(pick("memoryMB"))])
  }
  exit(0)
}
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
app.run()
