/**
 * The window GitHub sends an owner back to (`app/data/github/callback.tsx`): it hands GitHub's answer to the console
 * tab that opened it (`githubSync.ts`), says so, and closes when it can. It calls nothing itself: the console tab is
 * the one signed in as the owner, and the gateway checks the signed state against that owner.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useLocalSearchParams } from "expo-router";
import { FlowEnd, FlowWait } from "../../../flow/FlowEnd";
import { githubReturnOf, handBackGithubReturn } from "./githubSync";

export type GithubReturn = "handing" | "done" | "orphan" | "request" | "cancelled";

const WORDS: Readonly<Record<GithubReturn, { title: string; line: string }>> = {
  handing: { title: "Connecting GitHub", line: "Handing GitHub's answer back to Context…" },
  done: { title: "GitHub is connected", line: "Context is reading it now. You can close this window." },
  orphan: { title: "Go back to Context", line: "The Context tab that started this was closed. Open the data page and connect GitHub again." },
  request: { title: "Waiting for an owner on GitHub", line: "GitHub sent the install to your organization's owners to approve. Connect it again once they have." },
  cancelled: { title: "GitHub was not connected", line: "Nothing was installed for Context. You can close this window." },
};

export function GithubCallbackScreen() {
  const params = useLocalSearchParams<Record<string, string | string[]>>();
  const back = useMemo(() => githubReturnOf(params), [params]);
  const [status, setStatus] = useState<GithubReturn>(typeof back === "string" ? back : "handing");
  const started = useRef(false);

  useEffect(() => {
    if (started.current || typeof back === "string") return;
    started.current = true;
    void handBackGithubReturn(back).then((answered) => {
      setStatus(answered ? "done" : "orphan");
      if (answered && typeof window !== "undefined") setTimeout(() => window.close(), 1200);
    });
  }, [back]);

  return <GithubCallbackBody status={status} />;
}

export function GithubCallbackBody({ status }: { status: GithubReturn }) {
  const words = WORDS[status];
  if (status === "handing") return <FlowWait words={words.line} testID="github-callback-page" />;
  return (
    <FlowEnd icon={status === "done" ? "checkCircle" : status === "request" ? "clock" : "info"} title={words.title} testID="github-callback-page">
      {words.line}
    </FlowEnd>
  );
}
