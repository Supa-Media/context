// Records the screen for some seconds and says when it reached its last look.
// It needs nothing from the app, so a signed build and Electron are timed alike.
//   screen <seconds> <folder for pictures>
// Prints {"changed": ms, "settled": ms, "frames": n, "how": "..."}: the first
// change, and the first moment from which the middle of the screen stays as it
// is at the end. Wall-clock milliseconds. "middles" is how light the middle of
// each picture was: [ms, 0 to 255].
import AppKit
import CoreMedia
import ScreenCaptureKit

let seconds = Double(CommandLine.arguments[1])!
let folder = URL(fileURLWithPath: CommandLine.arguments[2])
let width = 960, height = 600
/// The clock, the menu bar and the Dock are not the app.
let rows = Int(Double(height) * 0.08)..<Int(Double(height) * 0.86)

struct Shot { let at: Double; let gray: [UInt8] }
var shots: [Shot] = []
let lock = NSLock()

func gray(_ image: CGImage) -> [UInt8] {
  var bytes = [UInt8](repeating: 0, count: width * height)
  bytes.withUnsafeMutableBytes { space in
    let context = CGContext(data: space.baseAddress, width: width, height: height, bitsPerComponent: 8,
                            bytesPerRow: width, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: 0)!
    context.interpolationQuality = .medium
    context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
  }
  return bytes
}

func keep(_ image: CGImage, at: Double) {
  let shot = Shot(at: at, gray: gray(image))
  lock.lock(); shots.append(shot); lock.unlock()
}

func differing(_ a: Shot, _ b: Shot, by least: Int = 24) -> Int {
  var count = 0
  for i in (rows.lowerBound * width)..<(rows.upperBound * width) where abs(Int(a.gray[i]) - Int(b.gray[i])) > least { count += 1 }
  return count
}

/// The middle eighth of the screen each way, inside any window that is centred.
func middle(_ shot: Shot) -> Int {
  var sum = 0, count = 0
  for y in (height * 7 / 16)..<(height * 9 / 16) {
    for x in (width * 7 / 16)..<(width * 9 / 16) { sum += Int(shot.gray[y * width + x]); count += 1 }
  }
  return sum / count
}

func save(_ shot: Shot, _ name: String) {
  var bytes = shot.gray
  let context = CGContext(data: &bytes, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width,
                          space: CGColorSpaceCreateDeviceGray(), bitmapInfo: 0)!
  let png = NSBitmapImageRep(cgImage: context.makeImage()!).representation(using: .png, properties: [:])
  try? png?.write(to: folder.appendingPathComponent(name))
}

final class Frames: NSObject, SCStreamOutput {
  let draw = CIContext()
  func stream(_ stream: SCStream, didOutputSampleBuffer buffer: CMSampleBuffer, of type: SCStreamOutputType) {
    let at = Date().timeIntervalSince1970 * 1000
    guard let pixels = buffer.imageBuffer else { return }
    let image = CIImage(cvPixelBuffer: pixels)
    if let made = draw.createCGImage(image, from: image.extent) { keep(made, at: at) }
  }
}

func record() async throws {
  let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
  let config = SCStreamConfiguration()
  config.width = width
  config.height = height
  config.showsCursor = false
  config.minimumFrameInterval = CMTime(value: 1, timescale: 30)
  let output = Frames()
  let stream = SCStream(filter: SCContentFilter(display: content.displays[0], excludingWindows: []), configuration: config, delegate: nil)
  try stream.addStreamOutput(output, type: .screen, sampleHandlerQueue: DispatchQueue(label: "frames"))
  try await stream.startCapture()
  print("ready"); fflush(stdout)
  try await Task.sleep(nanoseconds: UInt64(seconds * 1e9))
  try await stream.stopCapture()
}

/// Slower, and allowed on machines where the other is not.
func poll() {
  print("ready"); fflush(stdout)
  let file = folder.appendingPathComponent("poll.jpg")
  let end = Date().addingTimeInterval(seconds)
  while Date() < end {
    let at = Date().timeIntervalSince1970 * 1000
    let shot = Process()
    shot.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
    shot.arguments = ["-x", "-t", "jpg", file.path]
    try? shot.run()
    shot.waitUntilExit()
    if let source = CGImageSourceCreateWithURL(file as CFURL, nil), let image = CGImageSourceCreateImageAtIndex(source, 0, nil) { keep(image, at: at) }
  }
}

var how = "stream"
do { try await record() } catch {
  how = "poll"
  FileHandle.standardError.write("no stream: \(error.localizedDescription)\n".data(using: .utf8)!)
  shots = []
  poll()
}
guard let first = shots.first, let last = shots.last else { print("{}"); exit(1) }
// A blinking caret is a few pixels. A line of words is hundreds.
let settled = (shots.lastIndex { differing($0, last) > 120 }).map { shots[min($0 + 1, shots.count - 1)] } ?? first
// Both apps open on a window of nearly black, and the runner's desktop is black.
let changed = shots.first { differing($0, first, by: 6) > 2000 }
save(last, "last.png")
save(settled, "settled.png")
let middles = shots.map { "[\($0.at),\(middle($0))]" }.joined(separator: ",")
print("{\"changed\":\(changed?.at ?? 0),\"settled\":\(settled.at),\"frames\":\(shots.count),\"how\":\"\(how)\",\"middles\":[\(middles)]}")
