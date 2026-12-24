import { useState } from "react";
import { CODE_FAILED } from "../useEmailSignIn";
import { CodeStep } from "./CodeStep";
import { NameStep } from "./NameStep";
import { OneSignInFrame } from "./OneSignInFrame";
import { OneSignInScreen } from "./OneSignInScreen";

/**
 * `/e2e-fixture?screen=one-sign-in`, for shots of the one sign-in. `step` is `welcome` (Google on), `no-google`,
 * `code`, `code-wrong`, `code-issued` (staff issue its codes, and it may use a password) or `name`. `from=tex` and
 * `next=` work as on `/login`. Every step is the real one in the real frame; only the code's sign-in is stubbed, as
 * getting there needs a live server.
 */
export function OneSignInFixture({ step }: { step: string | undefined }) {
  if (step === "code" || step === "code-wrong" || step === "code-issued") return <Code step={step} />;
  if (step === "name") {
    return (
      <OneSignInFrame testID="login-page">
        <NameStep onDone={() => {}} />
      </OneSignInFrame>
    );
  }
  return <OneSignInScreen google={step !== "no-google"} />;
}

function Code({ step }: { step: "code" | "code-wrong" | "code-issued" }) {
  const [code, setCode] = useState("");
  const issued = step === "code-issued";
  return (
    <OneSignInFrame testID="login-page">
      <CodeStep
        to="maya@example.com"
        where="email"
        flow={{ code, setCode, error: step === "code-wrong" && code === "" ? CODE_FAILED : null, resent: false, verify: async () => {} }}
        mailed={!issued}
        onResend={() => {}}
        onUsePassword={issued ? () => {} : undefined}
        onChange={() => {}}
      />
    </OneSignInFrame>
  );
}
