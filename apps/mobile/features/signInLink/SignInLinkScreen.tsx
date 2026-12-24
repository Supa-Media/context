import { useEffect, useRef, useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useAction } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { firstParam } from "../invite/invite";
import { usePhoneSignIn } from "../auth/usePhoneSignIn";
import { landAfterSignIn } from "../auth/landing";
import { rememberFromTex } from "../auth/gmailFirst/fromTex";
import { afterSignIn, askForCode, stepAfter, toOrdinarySignIn, type LinkStep, type OpenAnswer } from "./signInLink";
import { LinkAskView, LinkCodeView, LinkExpiredView } from "./SignInLinkViews";

/**
 * `/signin/<token>`: the link Tex texts once the notes of somebody set up by
 * text are ready (`functions/textSignIn.ts`). It is a page with one button,
 * which texts a code to the phone the link was texted to, from Tex's line when
 * that phone texts Tex; the code, typed back, signs in and goes on to the
 * link's own destination. The link alone never signs anybody in, so a
 * forwarded link is no use to whoever it was forwarded to (Q14, Sayo and
 * Billy, 2026-11-30; built on Billy's conditions of 2026-12-01).
 *
 * Opening the page sends nothing (Dev, 2026-12-21: "it's weird getting a code
 * the user didn't explicitly ask for"). A press that sends nothing says why and
 * leaves the button there; only somebody who picks the ordinary sign-in goes
 * to it.
 *
 * The page holds the link, never the number: it shows the phone's last four
 * digits, and signs in and texts again by the link.
 */
export function SignInLinkScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ token?: string | string[] }>();
  const token = firstParam(params.token);
  const open = useAction(api.functions.textSignIn.open);
  const resend = useAction(api.functions.textSignIn.resend);
  const [answer, setAnswer] = useState<OpenAnswer | null>(null);
  const [step, setStep] = useState<LinkStep>(token === null ? { step: "expired" } : { step: "ask", error: null });
  const [sending, setSending] = useState(false);
  const pressed = useRef(false);

  // Every one of these links leads to connecting a Gmail, which then goes back to Messages.
  useEffect(() => rememberFromTex(), []);

  async function send() {
    // A ref, not `sending`: two taps in one frame would both read it false.
    if (token === null || pressed.current) return;
    pressed.current = true;
    setSending(true);
    const next = await askForCode(answer, {
      open: async () => (await open({ token })) as OpenAnswer,
      resend: () => resend({ token }),
    });
    pressed.current = false;
    setSending(false);
    setAnswer(next);
    setStep(stepAfter(next));
  }

  const ordinary = () => router.replace(toOrdinarySignIn(answer) as never);

  if (step.step === "expired") return <LinkExpiredView onSignIn={ordinary} />;
  if (step.step === "code" && token !== null && answer?.status === "open") {
    return <LinkCode answer={answer} link={{ token, ending: answer.ending }} onAnotherWay={ordinary} />;
  }
  return (
    <LinkAskView
      sending={sending}
      error={step.step === "ask" ? step.error : null}
      onSend={() => void send()}
      onAnotherWay={ordinary}
    />
  );
}

/** The code half, once a code is on its way to the phone the link was texted to. */
function LinkCode({
  answer,
  link,
  onAnotherWay,
}: {
  answer: OpenAnswer;
  link: { token: string; ending: string };
  onAnotherWay: () => void;
}) {
  const router = useRouter();
  const flow = usePhoneSignIn({
    link,
    onSignedIn: () => landAfterSignIn(afterSignIn(answer), (href) => router.replace(href as never)),
    onUnavailable: onAnotherWay,
  });
  return (
    <LinkCodeView
      sentTo={flow.sentTo ?? ""}
      code={flow.code}
      busy={flow.submitting}
      error={flow.error}
      resent={flow.resent}
      onCode={flow.setCode}
      onComplete={(value) => void flow.verify(value)}
      onResend={() => void flow.send(true)}
      onAnotherWay={onAnotherWay}
    />
  );
}
