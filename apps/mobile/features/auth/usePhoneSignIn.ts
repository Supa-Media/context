import { trackEvent } from "../observability/client";
import { useRef, useState } from "react";
import { useAction } from "convex/react";
import { useAuthActions } from "@convex-dev/auth/react";
import { api } from "@context/convex/_generated/api";
import { OTP_LENGTH } from "./CodeBoxes";
import { CODE_FAILED, startError, type StartStatus } from "./phoneSignIn";
import { phoneEnding } from "../signInLink/signInLink";
import { adCampaign } from "./adCampaign";
import { firstTouch, signupSite } from "./firstTouch";
import { landingPage } from "./landingPage";
import { reportMetaLead } from "./metaPixel";
import { reportWaitlistSignUp } from "./xPixel";

/** The provider `apps/convex/auth.ts` registers for a texted code. */
export const PHONE_VERIFY_PROVIDER = "phone-verify";
/** The provider `apps/convex/auth.ts` registers for the code a link Tex texted sent (`functions/textSignIn.ts`). */
export const LINK_SIGN_IN_PROVIDER = "text-sign-in-link";

/**
 * The phone field on the sign-in page, as state (Dev2, 2026-10-09).
 *
 * A phone an account holds, or one staff let in, is texted a code, and the
 * code signs in (making the account, for a let-in phone). Any other phone is
 * put on the waitlist and `waitlist` says so. Without Twilio on this
 * deployment, `onUnavailable` hands over to the email field.
 */
export function usePhoneSignIn(options: {
  onSignedIn: () => void;
  onUnavailable: () => void;
  /**
   * A link Tex texted: the form opens on its code, shown by the phone's last
   * four digits, and signs in and texts again by the link, never the number.
   */
  link?: { token: string; ending: string };
}) {
  const { signIn } = useAuthActions();
  const start = useAction(api.functions.phoneSignIn.start);
  const resendLink = useAction(api.functions.textSignIn.resend);

  const [phone, setPhone] = useState("");
  const [link, setLink] = useState<{ token: string; ending: string } | null>(options.link ?? null);
  const [sentTo, setSentTo] = useState<string | null>(options.link ? phoneEnding(options.link.ending) : null);
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const engaged = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const [waitlist, setWaitlist] = useState<"joined" | "already" | null>(null);
  // The last answer to `start`, for a page that words its own errors (tex.lc).
  const [startStatus, setStartStatus] = useState<StartStatus | null>(null);

  async function send(again = false) {
    setError(null);
    setSubmitting(true);
    trackEvent("signup_submitted", { method: "phone", resend: again });
    try {
      const landing = landingPage();
      const campaign = adCampaign();
      const touch = firstTouch();
      const site = signupSite();
      // A link Tex texted asks again by its token, so the page never holds the number.
      const result = (
        link !== null
          ? await resendLink({ token: link.token })
          : await start({
              phone: sentTo ?? phone,
              ...(landing === undefined ? {} : { landing }),
              ...(campaign === undefined ? {} : { campaign }),
              ...(touch === undefined ? {} : { touch }),
              ...(site === undefined ? {} : { site }),
            })
      ) as { status: StartStatus; phone?: string; conversionId?: string };
      const outcome = ["sent", "joined", "already", "unavailable", "invalid_phone", "too_many", "paused", "failed"].includes(result.status) ? result.status : "failed";
      trackEvent("signup_result", { method: "phone", result: outcome, resend: again });
      setError(startError(result.status));
      setStartStatus(result.status);
      // A link keeps the phone it was opened with; a typed number takes the one the code went to.
      const sentPhone = link !== null ? sentTo : (result.phone ?? null);
      if (result.status === "sent" && sentPhone !== null) {
        setSentTo(sentPhone);
        setCode("");
        setResent(again);
      } else if (result.status === "joined" || result.status === "already") {
        if (result.status === "joined") {
          // The same sign-up events as joining with an address, so an ad
          // counts a phone sign-up too (the landing pages lead with a phone).
          reportWaitlistSignUp(result.conversionId);
          reportMetaLead(result.conversionId);
        }
        setWaitlist(result.status);
      } else if (result.status === "unavailable") {
        options.onUnavailable();
      }
    } catch {
      trackEvent("signup_result", { method: "phone", result: "failed", resend: again });
      setError(startError("failed"));
      setStartStatus("failed");
    } finally {
      setSubmitting(false);
    }
  }

  async function verify(value = code) {
    if (sentTo === null || value.length !== OTP_LENGTH) return;
    setError(null);
    setSubmitting(true);
    trackEvent("signin_code_submitted", { method: "phone" });
    try {
      // A refused code answers "not signed in" rather than throwing.
      const result =
        link !== null
          ? await signIn(LINK_SIGN_IN_PROVIDER, { token: link.token, code: value })
          : await signIn(PHONE_VERIFY_PROVIDER, { phone: sentTo, code: value });
      trackEvent("signin_code_result", { method: "phone", result: result.signingIn ? "success" : "failed" });
      if (result.signingIn) options.onSignedIn();
      else {
        setError(CODE_FAILED);
        setCode("");
      }
    } catch {
      trackEvent("signin_code_result", { method: "phone", result: "failed" });
      setError(CODE_FAILED);
      setCode("");
    } finally {
      setSubmitting(false);
    }
  }

  function changeNumber() {
    if (submitting) return;
    setWaitlist(null);
    setLink(null);
    setSentTo(null);
    setCode("");
    setError(null);
    setResent(false);
  }

  return {
    phone,
    setPhone: (value: string) => {
      if (!engaged.current && value.trim() !== "") {
        engaged.current = true;
        trackEvent("signup_started", { method: "phone" });
      }
      setPhone(value);
      setError(null);
    },
    sentTo,
    code,
    setCode: (value: string) => {
      setCode(value);
      setError(null);
    },
    submitting,
    error,
    resent,
    waitlist,
    startStatus,
    canSend: phone.trim().length >= 7,
    send,
    verify,
    changeNumber,
  };
}

export type PhoneSignIn = ReturnType<typeof usePhoneSignIn>;
