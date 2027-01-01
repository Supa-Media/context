/** The microphone beside a box: press to speak, press again to stop. Absent where this surface can't listen. */

import { Button } from "../../../../design/components/Button";
import { Icon } from "../../../../design/components/Icon";
import { useColors } from "../../../../design/theme";
import type { DictationFailure } from "../../../../voice/dictation";
import type { PhoneNotice } from "../../../../voice/phone/speech";
import type { PhoneSpeech } from "../../../../voice/phone/usePhoneSpeech";
import type { useComposerDictation } from "../../../../tex/chat/useComposerDictation";

export type Dictation = ReturnType<typeof useComposerDictation>;

/** Why nothing was typed in the phone app, where the recording is already gone. */
const ON_PHONE: Record<DictationFailure, string> = {
  denied: "Context can’t use the microphone. Turn it on in your phone’s Settings.",
  "no-microphone": "Something else is using the microphone. Try again when it’s free.",
  unreachable: "That wasn’t typed. Check your connection and say it again.",
  offline: "That wasn’t typed. Check your connection and say it again.",
  unsupported: "This phone can’t record here.",
};
const NOTICE: Record<PhoneNotice, string> = {
  unheard: "No words were heard. Press the microphone and try again.",
  limit: "That’s the 3-minute limit. Press the microphone to say more.",
};
type Stands = Pick<PhoneSpeech, "now" | "notice" | "unread">;
/** What the box says while the phone app records, then types. Nothing until the microphone is open. */
export const phoneBusyLine = ({ now }: Stands): string | null => (now === "listening" ? "Listening. Press again to stop." : now === "typing" ? "Typing what you said…" : null);
/** What it says once that is over: why nothing was typed, or what to do next. */
export const phoneOverLine = (dictation: Dictation, { now, notice, unread }: Stands): string | null =>
  now !== null ? null : dictation.failure !== null ? ON_PHONE[dictation.failure] : notice !== null ? NOTICE[notice] : unread ? "The microphone didn’t open. Check your connection and try again." : null;

/** What the box says while it listens, or why it can't. */
export const heardLine = (dictation: Dictation): string | null => dictation.error ?? (dictation.live ? (dictation.interim === "" ? "Listening…" : dictation.interim) : null);

/** Filled and named for stopping only while it hears: on the phone `now` says when that is, and between the two it takes no press. */
export function MicKey({ dictation, now = null, side, onPress, testID }: { dictation: Dictation; now?: PhoneSpeech["now"]; side: number; onPress: () => void; testID: string }) {
  const colors = useColors();
  if (!dictation.available) return null;
  const live = now === null ? dictation.live : now === "listening";
  return (
    <Button
      kind="icon"
      size={side >= 44 ? "lg" : "sm"}
      label={live ? "Stop dictating" : "Dictate"}
      disabled={now === "opening" || now === "typing"}
      onPress={onPress}
      style={{ width: side, height: side, flexShrink: 0, alignSelf: "flex-end", ...(live ? { backgroundColor: colors.primaryFill } : {}) }}
      icon={({ color }) => <Icon name="mic" size={side >= 44 ? 20 : 16} color={live ? colors.primaryLabel : color} />}
      testID={testID}
    />
  );
}
