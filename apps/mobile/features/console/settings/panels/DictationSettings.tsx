import { useState } from "react";
import { Platform } from "react-native";
import { useConvex } from "convex/react";
import { DICTATION_CONSENT_COPY, DICTATION_SETTINGS_COPY } from "@context/shared";

import { Switch } from "../../../design/components/Switch";
import { TranscriptionConsent } from "../../../meetings/components/TranscriptionConsent";
import { CONSENT_NOT_SAVED, useTranscriptionConsentAnswer } from "../../../meetings/useTranscriptionConsent";
import { allowDictation, refuseDictation } from "../../../voice/dictationAnswer";
import { stopSpeaking } from "../../../voice/phone/turnedOff";
import { RowProblem, SettingsRow } from "../rows/SettingsRow";

/** Account consent for cloud dictation, including browser fallback. */
export function DictationSettings() {
  return useConvex() === undefined ? null : <DictationSettingsLive />;
}

function DictationSettingsLive() {
  const answer = useTranscriptionConsentAnswer();
  const client = useConvex();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const on = answer?.dictation?.allowed;
  if (!answer || on === undefined) return null;
  const { account } = answer;

  const save = (work: Promise<unknown>) => {
    setBusy(true);
    setFailed(false);
    work.then(() => setAsking(false), () => setFailed(true)).finally(() => setBusy(false));
  };
  /** Off here first: a microphone still open closes, a recording not yet sent never goes and the next press asks, whatever the network does next. */
  const turnOff = () => {
    stopSpeaking();
    save(refuseDictation(client, account));
  };
  /** Not now while the yes is still being saved takes it back. */
  const decline = () => {
    setAsking(false);
    if (busy) save(refuseDictation(client, account));
  };
  const copy = DICTATION_SETTINGS_COPY;
  return (
    <>
      <SettingsRow
        icon="mic"
        title={copy.title}
        value={Platform.OS === "web" ? (on ? "Cloud fallback on" : "On device only") : on ? copy.on : copy.off}
        testID="dictation-consent"
        control={<Switch value={on} disabled={busy} onValueChange={(next) => (next ? setAsking(true) : turnOff())} label={copy.title} testID="dictation-consent-switch" />}
      />
      {failed && !asking ? <RowProblem testID="dictation-consent-unsaved">Off on this device, but not saved to your account. Try again.</RowProblem> : null}
      {asking ? (
        <TranscriptionConsent copy={DICTATION_CONSENT_COPY} card busy={busy} failed={failed ? CONSENT_NOT_SAVED : null} onDecline={decline} onAllow={() => save(allowDictation(client, account))} />
      ) : null}
    </>
  );
}
