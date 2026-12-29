import Foundation

// Same inode as AVAudioRecorder's growing file. The cache name can be
// removed on relaunch without losing the samples already written by iOS.
enum MeetingWav {
  static func link(_ source: String, _ destination: String,
                   cacheRoot: URL? = nil, documentsRoot: URL? = nil) -> Bool {
    let fs = FileManager.default
    guard let from = URL(string: source), let to = URL(string: destination),
          from.isFileURL, to.isFileURL,
          let cache = cacheRoot ?? fs.urls(for: .cachesDirectory, in: .userDomainMask).first,
          let documents = documentsRoot ?? fs.urls(for: .documentDirectory, in: .userDomainMask).first,
          from.resolvingSymlinksInPath().deletingLastPathComponent().path == cache.appendingPathComponent("ExpoAudio").resolvingSymlinksInPath().path,
          from.lastPathComponent.hasPrefix("recording-"), from.pathExtension == "wav",
          to.deletingLastPathComponent().resolvingSymlinksInPath().deletingLastPathComponent().path == documents.appendingPathComponent("meeting-audio").resolvingSymlinksInPath().path,
          to.pathExtension == "active" else { return false }
    do {
      try fs.linkItem(at: from, to: to)
      var link = to
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try? link.setResourceValues(values)
      return true
    } catch { return false }
  }
}
