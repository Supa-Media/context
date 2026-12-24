import { useState } from "react";
import { CODE_FAILED, startError } from "../auth/phoneSignIn";
import { phoneEnding } from "./signInLink";
import { LinkAskView, LinkCodeView, LinkExpiredView } from "./SignInLinkViews";

/**
 * `/e2e-fixture?screen=signin-link` (`&state=ask|sending|failed|too-many|code|code-wrong|resent|expired`): the page a
 * link Tex texted opens, in every state.
 */
export function SignInLinkFixture({ state = "ask" }: { state?: string }) {
  const [code, setCode] = useState("");
  const none = () => {};
  if (state === "expired") return <LinkExpiredView onSignIn={none} />;
  if (state === "code" || state === "code-wrong" || state === "resent") {
    return (
      <LinkCodeView
        sentTo={phoneEnding("0100")}
        code={code}
        busy={false}
        error={state === "code-wrong" && code === "" ? CODE_FAILED : null}
        resent={state === "resent"}
        onCode={setCode}
        onComplete={none}
        onResend={none}
        onAnotherWay={none}
      />
    );
  }
  const error = state === "failed" ? startError("failed") : state === "too-many" ? startError("too_many") : null;
  return <LinkAskView sending={state === "sending"} error={error} onSend={none} onAnotherWay={none} />;
}
