import type { MeetingsControllerShape } from "./shape";

// Exactly one subscription belongs to the current meeting. Previously a
// second meeting could send its words to every earlier meeting in this process.
export function bindRecorder(controller: MeetingsControllerShape, meetingId: string): void {
  const config = controller.require();
  controller.detachRecorder();
  controller.listeningFor = meetingId;
  controller.recorderOff.push(
    config.recorder.onSegment((segment) => {
      controller.apply(meetingId, { type: "segment", segment });
    }),
  );
  controller.recorderOff.push(config.recorder.onError((error) => {
    /*
      A capture failure never ends a meeting, recoverable or not, and it never
      moves the session's state — see `start` above. The typed notes are the
      product and they keep working; what changes is what the screen is
      allowed to claim about the transcript.

      A recoverable interruption (a phone call, Siri) also lands here so the
      chip can say so while it lasts; `capture-back` or the next `start` clears it.
    */
    if (error.kind === "capture-back") {
      if (controller.snapshot.captureError === error.message) controller.set({ ...controller.snapshot, captureError: null });
      return;
    }
    if (error.kind === "background-unavailable") {
      controller.activityControlTokens.delete(meetingId);
      controller.activity.end(meetingId);
      controller.set({ ...controller.snapshot, backgroundCaptureWarning: error.message });
      return;
    }
    if (error.kind === "call-audio-missing") {
      controller.set({ ...controller.snapshot, callAudioWarning: error.message, callAudioNote: null });
      return;
    }
    if (error.kind === "call-audio-skipped" || error.kind === "call-audio-room") {
      controller.set({
        ...controller.snapshot,
        callAudioNote: {
          kind: error.kind === "call-audio-room" ? "room" : "skipped",
          message: error.message,
        },
      });
      return;
    }
    if (!error.recoverable) {
      controller.activityControlTokens.delete(meetingId);
      controller.activity.end(meetingId);
    }
    controller.set({ ...controller.snapshot, captureError: error.message, ...(!error.recoverable ? { typedOnly: true } : {}) });
  }));
}
