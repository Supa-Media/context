import { useEffect, useMemo, useRef, useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { CONSOLE_ROUTE } from "../../auth/redirect";
import { FlowEnd, FlowWait } from "../../flow/FlowEnd";
import { completeGoogleCallbackOnce, joinGoogleCallback } from "./completeGoogleCallback";
import {
  forgetGoogleCompletionSecret,
  googleE2ECompletionSecret,
  parseGoogleCallback,
  peekGoogleCompletionSecret,
} from "./google";
import { GmailDone } from "../../auth/gmailFirst/GmailDone";
import { forgetGmailFirst, readGmailFirst } from "../../auth/gmailFirst/gmailFirst";

export function GoogleCallbackScreen() {
  const params = useLocalSearchParams<{
    code?: string | string[];
    state?: string | string[];
    error?: string | string[];
    completionSecret?: string | string[];
  }>();
  const callback = useMemo(
    () => parseGoogleCallback(params),
    [params],
  );
  const router = useRouter();
  const started = useRef(false);
  const [status, setStatus] = useState<"working" | "done" | "failed">(
    callback.kind === "ready" ? "working" : "failed",
  );
  // Sent by a Gmail-first page: answered in its words once done (`GmailDone`).
  const [gmailFirst] = useState(readGmailFirst);
  useEffect(() => {
    if (status !== "working") forgetGmailFirst();
  }, [status]);

  useEffect(() => {
    if (started.current || callback.kind !== "ready") return;
    started.current = true;
    const { state, code } = callback;
    /*
      A remount of this screen (same URL, same state) joins the completion the
      first mount started instead of failing: the secret is read without being
      removed, and forgotten only once the call has settled. The server spends
      the attempt on its first use, so a second call could only be refused.
    */
    let completion = joinGoogleCallback(state);
    if (completion === null) {
      const completionSecret = peekGoogleCompletionSecret(state) ?? googleE2ECompletionSecret(params);
      if (completionSecret === null) {
        setStatus("failed");
        return;
      }
      completion = completeGoogleCallbackOnce({ state, code, completionSecret });
    }
    void completion
      .then(
        () => setStatus("done"),
        () => setStatus("failed"),
      )
      .finally(() => forgetGoogleCompletionSecret(state));
  }, [callback, params]);

  if (status === "done" && gmailFirst !== null) return <GmailDone mode={gmailFirst} />;
  return <GoogleCallbackBody state={callback.kind === "cancelled" ? "cancelled" : status} onLeave={() => router.replace(CONSOLE_ROUTE)} />;
}

/** What each way back from Google says. */
const SAID = {
  cancelled: ["Google was not connected", "No account was added. Your notes are unchanged."],
  done: ["Google is connected", "Your mail and calendar are on their way in. Settings shows how far along they are."],
  failed: ["Google did not connect", "This connection expired, failed, or was opened in a different browser. Start it again from Settings."],
} as const;

export function GoogleCallbackBody({ state, onLeave }: { state: "working" | keyof typeof SAID; onLeave: () => void }) {
  if (state === "working") return <FlowWait words="Google is connecting" testID="google-callback-page" />;
  const [title, detail] = SAID[state];
  return (
    <FlowEnd icon={state === "done" ? "checkCircle" : "info"} title={title} testID="google-callback-page" action={{ label: "Open Context", onPress: onLeave }}>
      {detail}
    </FlowEnd>
  );
}
