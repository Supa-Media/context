/**
 * The microphone beside a box in the phone app: the question before the first recording, then the recording. Asked of
 * the account at every press, so a no made anywhere holds here before the microphone opens.
 */

import { createElement, useContext, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { AppState } from "react-native";
import { DICTATION_CONSENT_COPY } from "@context/shared";
import { CONSENT_NOT_SAVED } from "../../meetings/useTranscriptionConsent";
import { TranscriptionConsent } from "../../meetings/components/TranscriptionConsent";
import type { DictationEngine } from "../engine";
import { phoneEngine } from "./engine";
import { phoneRecorder } from "./recorder";
import { SpeechContext } from "./speechPort";

export interface PhoneSpeech {
  engine: DictationEngine;
  /** Runs `go` once the account has said yes. Not now runs nothing and opens no microphone. */
  ask: (go: () => void) => void;
  /** The yes could not be read, so nothing was opened. */
  unread: boolean;
  sheet: ReactElement | null;
}

export function usePhoneSpeech(): PhoneSpeech | null {
  const port = useContext(SpeechContext);
  const engine = useMemo(() => (port === null ? null : phoneEngine(phoneRecorder(), port.toText)), [port]);
  const [asking, setAsking] = useState<{ go: () => void } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [unread, setUnread] = useState(false);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  // The phone stops the microphone soon after the app leaves the screen, so what was said is typed then.
  useEffect(() => {
    const heard = AppState.addEventListener("change", (now) => {
      if (now === "background") engine?.leave();
    });
    return () => heard.remove();
  }, [engine]);
  if (port === null || engine === null) return null;

  const close = () => {
    setAsking(null);
    setBusy(false);
    setFailed(null);
  };
  const allow = () => {
    setBusy(true);
    setFailed(null);
    port.allow().then(
      () => {
        if (!here.current) return;
        const go = asking?.go;
        close();
        go?.();
      },
      () => {
        if (!here.current) return;
        setBusy(false);
        setFailed(CONSENT_NOT_SAVED);
      },
    );
  };
  return {
    engine,
    unread,
    ask: (go) => {
      setUnread(false);
      port.allowed().then(
        (yes) => {
          if (!here.current) return;
          if (yes) go();
          else setAsking({ go });
        },
        () => here.current && setUnread(true),
      );
    },
    sheet: asking === null ? null : createElement(TranscriptionConsent, { copy: DICTATION_CONSENT_COPY, card: true, onAllow: allow, onDecline: close, busy, failed }),
  };
}
