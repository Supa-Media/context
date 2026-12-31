import { createElement, useMemo, useRef, type ReactElement } from "react";
import type { AppRecorder, AppRecordings, Loudness } from "@context/sdk/recordings";
import { appRecorder } from "./appRecorder";
import { callAudioGivenUp, readCallAudioMemory } from "./callAudioMemory";
import { isRecordingId } from "./clip";
import { onRecorderLevel, onRecorderSplit, useAudioLevel, useSplitAudioLevel } from "./level";
import { canRecognizeOffline } from "./localSpeech";
import { setMicrophoneInUse } from "./microphoneInUse";
import { previewWords, useMeetingPreview } from "./preview";
import type { AppRecorder as HeldRecorder } from "./recorder";
import { holdRecordingLease, recordingElsewhere, releaseRecordingLease } from "./recordingLease";
import { drainSpooledAudio, forgetMeetingAudio, restoreSpooledAudio, spooledAudioCounts } from "./spoolDrain";
import { onSpoolChange } from "@context/recordings/spoolShared";
import { cloudTranscriptionAllowed, onTranscriptionConsentChange } from "./transcriber";
import { needsTranscriptionConsent, useTranscriptionConsentGate } from "./useTranscriptionConsent";
import { getDesktopBridge } from "@context/desktop-bridge";

/**
 * Whose a recording is, told from its id, so nothing extra is stored beside the audio. Every recording made before apps
 * had their own is Meetings', and its id already says so. An app not named here can't record; naming it means giving it
 * a prefix of its own and teaching `isRecordingId` that prefix. Before a second one is named, loudness and the number of
 * times `send` asks `mine` have to stop telling it about the other's recordings.
 */
const OWNS: Readonly<Record<string, (recordingId: unknown) => boolean>> = {
  meetings: isRecordingId,
};

const NOT_YOURS = "This recording can't be reached.";

/**
 * Recording, as `app` is offered it (`@context/sdk/recordings`, `AppRecordings`). The host calls this with the app's own
 * name and hands over the answer. It is not in this folder's front door, so an app can't ask for another's.
 */
export function recordingsFor(app: string): AppRecordings {
  const owns = Object.hasOwn(OWNS, app) ? OWNS[app]! : null;
  if (owns === null) throw new Error("This app can't record");
  /** What only Context holds of each recorder it handed out: the demo's own audio. */
  const held = new WeakMap<AppRecorder, HeldRecorder>();
  const demoAudio = (recorder?: AppRecorder) => (recorder === undefined ? undefined : held.get(recorder)?.visitorAudio);
  const only = <T>(all: Readonly<Record<string, T>>): Record<string, T> =>
    Object.fromEntries(Object.entries(all).filter(([id]) => owns(id)));

  return {
    async recorder(workspaceId, visitor) {
      const full = await appRecorder(workspaceId, visitor);
      // Descriptors, not values: `state` is read live.
      const { visitorAudio: _kept, ...parts } = Object.getOwnPropertyDescriptors(full);
      const offered = Object.defineProperties({}, parts) as AppRecorder;
      offered.start = async (options) => {
        // Read once, so the id that is checked is the id that is recorded under.
        const own = options && { ...options };
        if (own !== undefined && !owns(own.sessionId)) throw new Error(NOT_YOURS);
        await full.start(own);
      };
      held.set(offered, full);
      return offered;
    },
    unsent: {
      counts: (recorder) => only(spooledAudioCounts(demoAudio(recorder))),
      onChange: onSpoolChange,
      // Every recording open in another tab is left alone, not only the ones this app can see.
      restore: async (elsewhere) => restoreSpooledAudio(new Set([...elsewhere, ...(await recordingElsewhere())])),
      send(delivery) {
        const visitor = demoAudio(delivery.recorder);
        // The app's own functions are called on its own object. Called on this one, `this` would hand them the audio.
        return drainSpooledAudio({
          visitor,
          owns: (id) => owns(id) && delivery.owns(id),
          mine: () => delivery.mine() && (visitor === undefined || visitor.current()),
          deliver: (id, segments, clipId) => delivery.deliver(id, segments, clipId),
          saved: (id, clipId) => delivery.saved?.(id, clipId) ?? false,
          ...(delivery.markCloud && { markCloud: async (id: string) => delivery.markCloud?.(id) }),
        });
      },
      worksOffline: canRecognizeOffline,
      async forget(recordingId, because) {
        if (because !== "the person confirmed the discard") throw new Error("Ask the person first");
        if (owns(recordingId)) await forgetMeetingAudio(recordingId);
      },
    },
    consent: {
      allowed: cloudTranscriptionAllowed,
      onChange: onTranscriptionConsentChange,
      needed: needsTranscriptionConsent,
      useConsent({ capability, visitor }) {
        const { gate, sheet } = useTranscriptionConsentGate({ capture: capability, visitor });
        return { ask: gate, question: useUnanswerable(sheet) };
      },
    },
    live: {
      useLevel: (live) => useAudioLevel(live),
      useLoudness: (live) => useSplitAudioLevel(live),
      onLoudness,
      usePreview: (recordingId) => useMeetingPreview(owns(recordingId) ? recordingId : ""),
      preview: { subscribe: previewWords.subscribe, words: (recordingId) => (owns(recordingId) ? previewWords.words(recordingId) : "") },
    },
    callAudio: {
      explainFirst() {
        const memory = readCallAudioMemory();
        return !memory.worked && !callAudioGivenUp(memory);
      },
    },
    tabs: {
      hold: (id) => { if (owns(id)) holdRecordingLease(id); },
      release: (id) => { if (owns(id)) releaseRecordingLease(id); },
      elsewhere: async (known) => new Set([...(await recordingElsewhere(known))].filter(owns)),
    },
    microphone: { busy: (inUse) => setMicrophoneInUse(app, inUse) },
  };
}

/** The question to draw, with nothing on it an app could answer it by. */
function useUnanswerable(sheet: ReactElement | null): ReactElement | null {
  const now = useRef(sheet);
  now.current = sheet;
  const Question = useMemo(() => function Question() { return now.current; }, []);
  return sheet === null ? null : createElement(Question);
}

/** The Mac app and a browser measure the person and the call apart; a phone has one number, the microphone's. */
function onLoudness(listener: (now: Loudness | null) => void): () => void {
  const bridge = getDesktopBridge();
  if (bridge !== null && typeof bridge.onLevel === "function") {
    return bridge.onLevel(({ mic, systemAudio }) => listener({ you: mic, call: systemAudio }));
  }
  let last: Loudness | null = null;
  const tell = (now: Loudness | null) => listener((last = now));
  const offs = [
    onRecorderSplit(tell),
    onRecorderLevel((one) => {
      if ((last?.call ?? null) === null) tell(one === null ? null : { you: one, call: null });
    }),
  ];
  return () => offs.forEach((off) => off());
}
