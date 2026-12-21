import { useEffect, useRef, useState } from "react";
import { currentTextTexDevice } from "../../onboarding/TextTexHandoff";
import { cameFromTex, forgetFromTex, messagesHref } from "./fromTex";
import { openMessages } from "./openMessages";

/** The longest to hold Messages back while "done" reaches the server: a phone pauses this page once Messages opens. */
const DONE_WAIT_MS = 1_500;

/**
 * The way back for somebody a Tex link sent to Google: once `ready`, tells Tex
 * they are done and opens Messages, once. A browser may refuse to open another
 * app without a tap (Chrome on Android does), so `open` is there for a button.
 * It is null on a computer with no Messages, where nothing is opened either.
 */
export function useBackToMessages(input: { ready: boolean; line: string | null; tellTex: () => Promise<unknown> }): {
  fromTex: boolean;
  open: (() => void) | null;
} {
  const [fromTex] = useState(() => cameFromTex());
  const [device] = useState(currentTextTexDevice);
  const latest = useRef(input);
  latest.current = input;
  const open = () => openMessages(messagesHref(latest.current.line));

  const went = useRef(false);
  const { ready } = input;
  useEffect(() => {
    if (!fromTex || !ready || went.current) return;
    went.current = true;
    forgetFromTex();
    const told = latest.current.tellTex().catch(() => undefined);
    if (device === "other") return;
    void Promise.race([told, new Promise((resolve) => setTimeout(resolve, DONE_WAIT_MS))]).then(open);
  }, [device, fromTex, ready]);

  return { fromTex, open: device === "other" ? null : open };
}
