import Intents
import UniformTypeIdentifiers
import UserNotifications

/// Draws what the server asked for and decides nothing. The alert's data says it:
/// `show: { picture: "https://…", key, as: "sender" | "picture", name, thread }`.
/// `key` opens the picture and goes in a header, so it is never part of an address.
/// Anything missing, slow or refused leaves the alert exactly as it was sent.
final class NotificationService: UNNotificationServiceExtension {
  private var deliver: ((UNNotificationContent) -> Void)?
  private var original: UNNotificationContent?
  private let lock = NSLock()
  private var work: Task<Void, Never>?

  override func didReceive(
    _ request: UNNotificationRequest,
    withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
  ) {
    deliver = contentHandler
    original = request.content
    guard let show = Self.show(request.content.userInfo) else { return finish(request.content) }
    work = Task { [weak self] in
      let drawn = try? await Self.draw(show, on: request.content)
      await MainActor.run { self?.finish(drawn ?? request.content) }
    }
  }

  override func serviceExtensionTimeWillExpire() {
    work?.cancel()
    if let original { finish(original) }
  }

  /// Once: the picture can arrive just as the time runs out, on another thread.
  private func finish(_ content: UNNotificationContent) {
    lock.lock()
    let send = deliver
    deliver = nil
    lock.unlock()
    send?(content)
  }

  /// Expo puts an alert's data under `body`, as an object or as text.
  private static func show(_ info: [AnyHashable: Any]) -> [String: Any]? {
    var data = info["body"] as? [String: Any]
    if data == nil, let text = (info["body"] as? String)?.data(using: .utf8) {
      data = (try? JSONSerialization.jsonObject(with: text)) as? [String: Any]
    }
    return data?["show"] as? [String: Any]
  }

  private static func draw(_ show: [String: Any], on content: UNNotificationContent) async throws -> UNNotificationContent {
    guard let link = show["picture"] as? String, let url = URL(string: link), url.scheme == "https" else { return content }
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
    if let key = show["key"] as? String { request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization") }
    let (file, response) = try await URLSession.shared.download(for: request)
    defer { try? FileManager.default.removeItem(at: file) }
    guard let http = response as? HTTPURLResponse, http.statusCode == 200,
      let mime = http.mimeType, let type = UTType(mimeType: mime), type.conforms(to: .image)
    else { return content }
    return show["as"] as? String == "sender"
      ? try await sender(show, picture: Data(contentsOf: file), on: content)
      : try picture(file, type: type, on: content)
  }

  private static func picture(_ file: URL, type: UTType, on content: UNNotificationContent) throws -> UNNotificationContent {
    guard let next = content.mutableCopy() as? UNMutableNotificationContent else { return content }
    let kept = FileManager.default.temporaryDirectory
      .appendingPathComponent(UUID().uuidString)
      .appendingPathExtension(type.preferredFilenameExtension ?? "jpg")
    try FileManager.default.copyItem(at: file, to: kept)
    next.attachments = [try UNNotificationAttachment(identifier: "picture", url: kept)]
    return next
  }

  private static func sender(_ show: [String: Any], picture: Data, on content: UNNotificationContent) async throws -> UNNotificationContent {
    let name = show["name"] as? String ?? content.title
    let person = INPerson(
      personHandle: INPersonHandle(value: name, type: .unknown), nameComponents: nil, displayName: name,
      image: INImage(imageData: picture), contactIdentifier: nil, customIdentifier: nil
    )
    let intent = INSendMessageIntent(
      recipients: nil, outgoingMessageType: .outgoingMessageText, content: content.body, speakableGroupName: nil,
      conversationIdentifier: show["thread"] as? String, serviceName: nil, sender: person, attachments: nil
    )
    let interaction = INInteraction(intent: intent, response: nil)
    interaction.direction = .incoming
    try await interaction.donate()
    return try content.updating(from: intent)
  }
}
