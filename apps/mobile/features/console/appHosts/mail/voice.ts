import type { NeedsMore, Nothing } from "../needsMore";
export { useComposerDictation } from "../../../tex/chat/useComposerDictation";
export type { DictationFailure } from "../../../voice/dictation";
export type { PhoneNotice, SpeechPort } from "../../../voice/phone/speech";
export { SpeechContext } from "../../../voice/phone/speechPort";
export { useLiveSpeech } from "../../../voice/phone/useLiveSpeech";
export type { PhoneSpeech } from "../../../voice/phone/usePhoneSpeech";

type Fits<Host extends Contract, Contract> = Host;
export type HostVoice = Fits<typeof import("./voice"), typeof import("@context/mail/host/voice")>;
export type HostVoiceAsks = Nothing<NeedsMore<typeof import("./voice"), typeof import("@context/mail/host/voice")>>;
