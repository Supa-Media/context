/**
 * The microphone beside a box in the phone app: the question before the first recording, then the recording. Asked of
 * the account at every press, so a no made anywhere holds here before the microphone opens.
 */

import { createElement, useContext, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { AccessibilityInfo, AppState } from "react-native";
import { DICTATION_CONSENT_COPY } from "@context/shared";
import { CONSENT_NOT_SAVED } from "../../meetings/useTranscriptionConsent";
import { TranscriptionConsent } from "../../meetings/components/TranscriptionConsent";
import type { DictationEngine } from "../engine";
import { phoneEngine } from "./engine";
import { phoneRecorder } from "./recorder";
import type { PhoneNotice, PhoneNow } from "./speech";
import { SpeechContext } from "./speechPort";
import { untilTurnedOff } from "./turnedOff";

export interface PhoneSpeech {
  engine: DictationEngine;
  /** Runs `go` once the account has said yes. Not now runs nothing and opens no microphone. */
  ask: (go: () => void) => void;
  /** The yes could not be read, so nothing was opened. */
  unread: boolean;
  /** Where the press stands, or null between presses. */
  now: PhoneNow | null;
  notice: PhoneNotice | null;
  /** The person has moved on: the notice goes. */
  hush: () => void;
  /** Speaks a line to a screen reader. */
  announce: (line: string) => void;
  sheet: ReactElement | null;
}

export function usePhoneSpeech(): PhoneSpeech | null {
  const port = useContext(SpeechContext);
  const [{ now, notice }, setStands] = useState<{ now: PhoneNow | null; notice: PhoneNotice | null }>({ now: null, notice: null });
  const engine = useMemo(() => (port === null ? null : phoneEngine(phoneRecorder(), port.toText, (now, notice = undefined) => setStands({ now, notice: notice ?? null }))), [port]);
  const [asking, setAsking] = useState<{ go: () => void } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [unread, setUnread] = useState(false);
  /** The yes being saved, until it has or the person takes it back. */
  const saving = useRef<AbortController | null>(null);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  // The phone stops the microphone soon after the app leaves the screen, so what was said is typed then.
  useEffect(() => {
    const heard = AppState.addEventListener("change", (state) => {
      if (state === "background") engine?.leave();
    });
    return () => heard.remove();
  }, [engine]);
  if (port === null || engine === null) return null;

  /** Not now, at any point: a yes still being saved is taken back, and its press never starts. */
  const close = () => {
    saving.current?.abort();
    saving.current = null;
    setAsking(null);
    setBusy(false);
    setFailed(null);
  };
  const allow = () => {
    setBusy(true);
    setFailed(null);
    const mine = new AbortController();
    saving.current = mine;
    port.allow(mine.signal).finally(untilTurnedOff(close)).then(
      () => {
        if (!here.current || mine.signal.aborted) return;
        saving.current = null;
        const go = asking?.go;
        close();
        go?.();
      },
      () => {
        if (!here.current || mine.signal.aborted) return;
        saving.current = null;
        setBusy(false);
        setFailed(CONSENT_NOT_SAVED);
      },
    );
  };
  return {
    engine,
    unread,
    now,
    notice,
    hush: () => setStands((was) => (was.notice === null ? was : { ...was, notice: null })),
    announce: (line) => AccessibilityInfo.announceForAccessibility(line),
    ask: (go) => {
      setUnread(false);
      setStands((was) => ({ ...was, notice: null }));
      // A yes read before this was turned off is not one any more.
      let off = false;
      const settled = untilTurnedOff(() => void (off = true));
      port.allowed().finally(settled).then(
        (yes) => {
          if (!here.current || off) return;
          if (yes) go();
          else setAsking({ go });
        },
        () => here.current && setUnread(true),
      );
    },
    sheet: asking === null ? null : createElement(TranscriptionConsent, { copy: DICTATION_CONSENT_COPY, card: true, onAllow: allow, onDecline: close, busy, failed }),
  };
}
