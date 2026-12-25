import { useState } from "react";
import { Platform } from "react-native";
import { useConvex, useMutation } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { DICTATION_CONSENT_COPY, DICTATION_CONSENT_VERSION, DICTATION_SETTINGS_COPY } from "@context/shared";

import { Switch } from "../../../design/components/Switch";
import { TranscriptionConsent } from "../../../meetings/components/TranscriptionConsent";
import { CONSENT_NOT_SAVED, useTranscriptionConsentAnswer } from "../../../meetings/useTranscriptionConsent";
import { stopSpeaking } from "../../../voice/phone/turnedOff";
import { RowProblem, SettingsRow } from "../rows/SettingsRow";

/**
 * Settings › Meetings, AI typing from your voice: the account's answer about speaking a message in the phone app, and
 * where to take it back (`docs/decisions/meetings/transcription-consent.md`). On every phone; on a computer only while
 * it is on, since nothing there asks for it.
 */
export function DictationSettings() {
  return useConvex() === undefined ? null : <DictationSettingsLive />;
}

function DictationSettingsLive() {
  const answer = useTranscriptionConsentAnswer();
  const allow = useMutation(api.functions.transcriptionConsent.allowTranscription);
  const withdraw = useMutation(api.functions.transcriptionConsent.withdrawTranscription);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const on = answer?.dictation?.allowed;
  if (on === undefined || (Platform.OS === "web" && !on)) return null;

  const save = (work: Promise<unknown>) => {
    setBusy(true);
    setFailed(false);
    work.then(() => setAsking(false), () => setFailed(true)).finally(() => setBusy(false));
  };
  /** Off here first: a microphone still open closes and a recording not yet sent never goes, whatever the network does next. */
  const turnOff = () => {
    stopSpeaking();
    save(withdraw({ about: "dictation" }));
  };
  /** Not now while the yes is still being saved takes it back: the no goes after it, on the same connection. */
  const decline = () => {
    setAsking(false);
    if (busy) save(withdraw({ about: "dictation" }));
  };
  const copy = DICTATION_SETTINGS_COPY;
  return (
    <>
      <SettingsRow
        icon="mic"
        title={copy.title}
        value={on ? copy.on : copy.off}
        testID="dictation-consent"
        control={<Switch value={on} disabled={busy} onValueChange={(next) => (next ? setAsking(true) : turnOff())} label={copy.title} testID="dictation-consent-switch" />}
      />
      {failed && !asking ? <RowProblem testID="dictation-consent-unsaved">That didn’t save, so it’s still on. Try again.</RowProblem> : null}
      {asking ? (
        <TranscriptionConsent copy={DICTATION_CONSENT_COPY} card busy={busy} failed={failed ? CONSENT_NOT_SAVED : null} onDecline={decline} onAllow={() => save(allow({ version: DICTATION_CONSENT_VERSION, about: "dictation" }))} />
      ) : null}
    </>
  );
}
