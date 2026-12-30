import { useState } from "react";
import { useConvex, useMutation } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { TRANSCRIPTION_SETTINGS_COPY } from "@context/shared";

import { Switch } from "../../../design/components/Switch";
import { RowProblem, SettingsRow } from "../rows/SettingsRow";
import { forgetSpooledAudio } from "../../../meetings/capture";
import {
  useTranscriptionConsentAnswer,
  useTranscriptionConsentGate,
  withdrawHereFor,
} from "../../../meetings/useTranscriptionConsent";

/** What the row says: a current yes, a no (or never asked), or a yes to an older disclosure. */
export type CloudTranscriptionState = "on" | "off" | "outdated";

const CLOUD = { audio: true, transcribesAt: "cloud" } as const;

/**
 * Settings › Meetings, AI transcripts and summaries: the account's answer, and the one
 * place to take it back (`docs/decisions/meetings/transcription-consent.md`).
 *
 * Turn off stops this device at once, before the account has heard: the
 * recorders read the answer before every chunk, so a meeting that is running
 * stops sending with its next one, and audio still waiting on this device is
 * deleted rather than sent later. The account is then told, which stops every
 * other device and every server boundary too. Allow puts the same dialog in
 * front as a New meeting does, so a yes here is given to the same words.
 *
 * Shown for every account, whatever it answered: somebody who said no has to
 * be able to see that it is off.
 */
export function CloudTranscriptionSettings() {
  // Nothing to read or save without a client: the demo and the render tests.
  return useConvex() === undefined ? null : <CloudTranscriptionSettingsLive />;
}

function CloudTranscriptionSettingsLive() {
  const answer = useTranscriptionConsentAnswer();
  const withdraw = useMutation(api.functions.transcriptionConsent.withdrawTranscription);
  const consent = useTranscriptionConsentGate({ capture: CLOUD, account: answer?.account });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);

  if (answer === undefined || answer === null) return null;
  const state: CloudTranscriptionState = answer.allowed ? "on" : answer.outdated ? "outdated" : "off";

  function turnOff() {
    // This device first, so nothing more leaves it even if the save fails,
    // and it stays off, across a restart too, until the account agrees or
    // Allow is pressed here.
    withdrawHereFor(answer!.account);
    void forgetSpooledAudio("cloud");
    setBusy(true);
    setProblem(false);
    withdraw({})
      .catch(() => setProblem(true))
      .finally(() => setBusy(false));
  }

  return (
    <>
      <CloudTranscriptionView
        state={state}
        busy={busy}
        problem={problem}
        onTurnOff={turnOff}
        onAllow={() => consent.gate(() => {})}
      />
      {consent.sheet}
    </>
  );
}

/** What the card draws, with no client behind it: the live card and the screenshot fixture. */
export function CloudTranscriptionView({
  state,
  busy,
  problem,
  onTurnOff,
  onAllow,
}: {
  state: CloudTranscriptionState;
  busy: boolean;
  problem: boolean;
  onTurnOff: () => void;
  onAllow: () => void;
}) {
  const copy = TRANSCRIPTION_SETTINGS_COPY;
  const on = state === "on";
  return (
    <>
      <SettingsRow
        icon="mic"
        title={copy.title}
        value={copy[state]}
        testID="cloud-transcription"
        valueTestID="cloud-transcription-state"
        control={
          /* On opens the question that asks for a yes; off is at once. */
          <Switch
            value={on}
            disabled={busy}
            onValueChange={(next) => (next ? onAllow() : onTurnOff())}
            label={copy.title}
            testID={on ? "cloud-transcription-turn-off" : "cloud-transcription-allow"}
          />
        }
      />
      {problem ? (
        <RowProblem testID="cloud-transcription-unsaved">Off on this device, but not saved to your account. Try again.</RowProblem>
      ) : null}
    </>
  );
}
