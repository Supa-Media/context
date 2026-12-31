import { useCallback, useRef } from "react";
import { Linking } from "react-native";
import { useRouter } from "expo-router";

import { meetingScreens } from "../../console/plugins/bundledScreens";
import { needsTranscriptionConsent, useTranscriptionConsentGate } from "../../recordings/useTranscriptionConsent";
import { browserName, callAudioGivenUp, readCallAudioMemory } from "../capture";
import { ownPersonalContext } from "../../console/identity";
import { meetings } from "../controller";
import { meetingsApp } from "../meetingsApp";
import type { CalendarEvent } from "../protocol";
import { meetingHref } from "../route";
import { openMacApp } from "../screensHost";
import type { MeetingFlow, MeetingFlowInput } from "../useMeetingFlow";
import { useMeetingsAnswer } from "./useMeetingsAnswer";
import { useRecordingComputer } from "./useRecordingComputer";

/**
 * Context's part of starting a meeting: whether there is a workspace for it, the computer this runs on, consent to the
 * cloud, and where the meeting is shown. Where its note goes is the recorder's to say, wherever the person is standing.
 */
export function useMeetingFlow({ contexts, destination, onClaimName, onStarted, visitor = false }: Pick<MeetingFlowInput, "contexts" | "destination" | "onClaimName" | "onStarted" | "visitor">): MeetingFlow {
  const { StartMeeting } = meetingScreens();
  const router = useRouter();
  const { capture } = useMeetingsAnswer((state) => state.device());
  const consent = useTranscriptionConsentGate({ capture, visitor });
  const [computer, approves] = useRecordingComputer(visitor || capture.transcribesAt === "device");
  // The answer is for the workspace the press was made in, and starts nothing in another.
  const ask = (run: () => void) => {
    const { workspaceId } = meetings.getSnapshot();
    consent.gate(() => {
      if (meetings.getSnapshot().workspaceId === workspaceId) run();
    });
  };
  const keys = useRef<{ start: () => void; join: (meeting: CalendarEvent, alreadyOpened?: boolean) => void }>(null);
  const browser = browserName();
  // After Not now nothing is recorded, so there is no call's sound to ask for.
  const asksToShare = () => {
    const memory = readCallAudioMemory();
    return !needsTranscriptionConsent(capture) && capture.systemAudioNeedsPicker && !memory.worked && !callAudioGivenUp(memory);
  };
  return {
    startMeetingFlow: useCallback(() => keys.current?.start(), []),
    joinMeetingFlow: useCallback((meeting, alreadyOpened) => keys.current?.join(meeting, alreadyOpened), []),
    sheet: (
      <>
        <StartMeeting
          ref={keys}
          app={meetingsApp}
          hasPlace={destination !== undefined || ownPersonalContext(contexts) !== null}
          onClaimName={onClaimName ?? null}
          computer={computer}
          consent={ask}
          asksToShare={asksToShare}
          browser={browser === "This browser" ? null : browser}
          onMacApp={openMacApp}
          onCall={(url: string) => void Linking.openURL(url).catch(() => {})}
          onShow={(id: string) => (onStarted === undefined ? router.push(meetingHref(id)) : onStarted(id))}
        />
        {consent.sheet}
        {approves}
      </>
    ),
  };
}
