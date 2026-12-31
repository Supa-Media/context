import { useEffect } from "react";
import { useConvex } from "convex/react";
import { useReachability } from "../offline/reachability";
import { setCaptureOffline } from "./connectivity";
import { setTranscriptionClient } from "./transcriber";
import { useTranscriptionConsentSync } from "./useTranscriptionConsent";

/**
 * What recording needs from the app, mounted once in the signed-in layout: the account's client, whether there is a
 * network, and the account's answer about the cloud. Meetings and dictation both rest on it and neither installs it.
 *
 * It is mounted above `useMeetingsSetup`, whose own effect drains kept audio the moment the network is back: by then
 * this one has already said so.
 */
export function useRecordingsHost(signedIn: boolean): void {
  useTranscriptionClient();
  useCaptureOffline();
  // Without the account's yes the client above is never used (docs/decisions/meetings/transcription-consent.md).
  useTranscriptionConsentSync(signedIn);
}

function useCaptureOffline(): void {
  const reachability = useReachability();
  useEffect(() => setCaptureOffline(reachability === "offline"), [reachability]);
}

/**
 * Hand the recorders the app's Convex client, for as long as a recording can
 * exist.
 *
 * Cloud transcription is a Convex action, and the recorders are outside React by
 * design — a recording outlives the screen that started it. `SupaConvexProvider`
 * keeps the app's single `ConvexReactClient` as a module singleton and does not
 * export it, so a hook inside the provider is the only thing that can put it
 * where `audio.ts` and `audio.web.ts` reach it. Building a second client would
 * be a second websocket, a second auth state and a second set of credentials on
 * the device.
 *
 * **Where it is called is the whole of this hook.** It used to live in
 * `useMeetingsSetup`, which is mounted in `app/(app)/meetings/_layout.tsx` — the
 * layout that unmounts the moment somebody leaves `/meetings/*`, while
 * `RecordingPill` is mounted a level up precisely because a recording outlives
 * those screens. So the install was wired to the half that does not: leave the
 * section mid-meeting and from the next chunk on `resolveTranscriber()` answered
 * `null`, and audio was recorded, base64-ed, deleted and thrown away while the
 * bar went on drawing a live timer.
 *
 * It belongs where the bar is, and for the same reason. `app/(app)/_layout.tsx`
 * calls it, and it is cleared on unmount for the reason it is set: a recorder
 * still holding the previous session's client after a sign-out would be
 * shipping one person's audio under another person's credentials.
 */
function useTranscriptionClient(): void {
  const convex = useConvex();
  useEffect(() => {
    setTranscriptionClient(convex);
    return () => setTranscriptionClient(null);
  }, [convex]);
}
