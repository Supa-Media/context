import ExpoModulesCore
import Foundation

public final class ContextRecordingsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ContextRecordings")

    OnCreate { MeetingSpeech.prepare() }

    Function("linkMeetingWav") { (source: String, destination: String) -> Bool in
      MeetingWav.link(source, destination)
    }

    Function("draftSpeechReady") { DraftSpeech.supported }
    AsyncFunction("draftSpeech") { (id: String, action: String) -> String in
      DraftSpeech.command(id, action)
    }
    Function("voiceModelState") { Parakeet.state.rawValue }
    Function("turnVoiceModel") { (on: Bool) in Parakeet.turn(on: on) }
    Function("speechReady") { MeetingSpeech.available() }
    AsyncFunction("authorizeSpeech") { () async -> Bool in
      await withCheckedContinuation { continuation in
        MeetingSpeech.authorize { allowed in
          // Here and not in `authorize`: dictation asks there too, and never uses this model.
          if allowed { Parakeet.warm() }
          continuation.resume(returning: allowed)
        }
      }
    }
    AsyncFunction("recognizeMeeting") { (audio: String) async -> String? in
      guard let data = Data(base64Encoded: audio) else { return nil }
      return await withCheckedContinuation { continuation in
        MeetingSpeech.recognize(data) { continuation.resume(returning: $0) }
      }
    }
  }
}
