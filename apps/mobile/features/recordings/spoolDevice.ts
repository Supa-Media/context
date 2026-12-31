import { currentAccount, homeOf } from "../offline/account";
import { currentTypingEpoch } from "../offline/epoch";
import { isMeetingId } from "@context/meetings/protocol";
import { linkWav } from "./appleSpeech";
import { createExpoSpool } from "@context/recordings/expo/spool";
import type { AudioSpool } from "@context/recordings/spoolShared";

export function createDeviceSpool() {
  return createExpoSpool({
    currentAccount, currentTypingEpoch, homeOf, isMeetingId, linkWav, root: "meeting-audio",
  });
}

export const deviceSpool: AudioSpool | null = createDeviceSpool();
