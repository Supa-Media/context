import { useEffect, useMemo, useRef, useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useAction, useConvexAuth, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { CONSOLE_ROUTE } from "../auth/redirect";
import { FlowEnd, FlowWait } from "../flow/FlowEnd";
import { firstParam } from "../invite/invite";
import {
  EXPIRED_LINK_MESSAGE,
  browserCompletionStore,
  callbackMessage,
  failureMessage,
  parseConnectCallback,
  providerParam,
  takeCompletionSecret,
  type CallbackOutcome,
} from "./connectFlow";

const SIGN_IN_FIRST = "Sign in to Context in this browser, then open the link from Tex again.";

/**
 * `/connect/<provider>?code=…&state=…` (or `?error=access_denied`): where a
 * provider sends the person after consent. The completion secret is read from
 * the browser that started the connection and removed in the same breath, so
 * the code is exchanged once, by the browser that asked for it.
 */
export function ConnectCallbackScreen() {
  const params = useLocalSearchParams<{
    provider?: string | string[];
    code?: string | string[];
    state?: string | string[];
    error?: string | string[];
  }>();
  const router = useRouter();
  const provider = providerParam(params.provider);
  const code = firstParam(params.code);
  const state = firstParam(params.state);
  const error = firstParam(params.error);
  // Memoized on the strings, so the effect below is not re-run by every render's new params object.
  const callback = useMemo(
    () => parseConnectCallback({ code: code ?? undefined, state: state ?? undefined, error: error ?? undefined }),
    [code, state, error],
  );
  const auth = useConvexAuth();
  const complete = useAction(api.functions.connections.completeProviderConnect);
  const [outcome, setOutcome] = useState<CallbackOutcome | null>(null);
  const started = useRef(false);

  useEffect(() => {
    // Wait for the session: an exchange sent before it is ready has nobody to act for.
    if (started.current || auth.isLoading) return;
    started.current = true;
    if (provider === null) {
      setOutcome({ kind: "failed", message: EXPIRED_LINK_MESSAGE });
      return;
    }
    // Taken whatever the answer, so a refused or stale callback leaves nothing behind.
    const completionSecret = takeCompletionSecret(provider, browserCompletionStore());
    if (callback.kind === "denied") {
      setOutcome({ kind: "denied" });
      return;
    }
    if (callback.kind === "incomplete") {
      setOutcome({ kind: "failed", message: failureMessage(null) });
      return;
    }
    if (!auth.isAuthenticated) {
      setOutcome({ kind: "failed", message: SIGN_IN_FIRST });
      return;
    }
    if (completionSecret === null) {
      setOutcome({ kind: "missing-secret" });
      return;
    }
    void (async () => {
      try {
        const done = await complete({
          provider,
          state: callback.state,
          code: callback.code,
          completionSecret,
        });
        // An app connected through its own MCP server finishes on the server; the query below watches it.
        setOutcome(
          done.pending === undefined
            ? { kind: "connected", teamName: done.teamName }
            : { kind: "finishing", teamName: done.teamName, since: done.pending },
        );
      } catch (failure) {
        setOutcome({ kind: "failed", message: failureMessage(failure) });
      }
    })();
  }, [auth.isLoading, auth.isAuthenticated, callback, complete, provider]);

  const finishing = outcome?.kind === "finishing" && provider !== null ? { provider, since: outcome.since } : "skip";
  const connection = useQuery(api.functions.connections.connectionState, finishing);
  useEffect(() => {
    if (outcome?.kind !== "finishing") return;
    if (connection === "connected") setOutcome({ kind: "connected", teamName: outcome.teamName });
    if (connection === "failed") setOutcome({ kind: "failed", message: failureMessage(null) });
  }, [outcome, connection]);

  return <ConnectCallbackBody outcome={outcome} onLeave={() => router.replace(CONSOLE_ROUTE)} />;
}

/** `null` while the answer is on its way. */
export function ConnectCallbackBody({ outcome, onLeave }: { outcome: CallbackOutcome | null; onLeave: () => void }) {
  if (outcome === null) return <FlowWait words="Finishing the connection…" testID="connect-callback-page" />;
  const message = callbackMessage(outcome);
  return (
    <FlowEnd
      icon={outcome.kind === "connected" ? "checkCircle" : outcome.kind === "finishing" ? undefined : "info"}
      title={message.headline}
      testID="connect-callback-page"
      action={{ label: "Open Context", onPress: onLeave }}
    >
      {message.body}
    </FlowEnd>
  );
}
