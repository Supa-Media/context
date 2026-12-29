import { useEffect } from "react";
import { useMutation } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { firstTouch, firstTouchSent, markFirstTouchSent, signupSite } from "./firstTouch";

/**
 * Tells the server, once per device after signing in, the first touch this
 * browser saw (`./firstTouch`), so a new account gets its sign-up channel
 * (`signupChannels.fromApp`). The server ignores it for an account more than
 * an hour old or one that has a channel already. Mounted by the signed-in
 * layout (`app/(app)/_layout.tsx`) above its gates, so it is sent the moment
 * an account is signed in: a new person held at the phone check, the email
 * gate or account setup is still inside the server's hour, where mounting it
 * past those gates (in `FeedbackHost`) let the hour run out and the first
 * touch, `ref` included, never arrived (Workhorse for Billy, 2026-12-01).
 * `enabled` is false until a session is there: signed out, the server would
 * ignore it and this device would be marked as sent.
 */
export function useSignupChannel({ enabled = true }: { enabled?: boolean } = {}): void {
  const send = useMutation(api.functions.signupChannels.fromApp);
  useEffect(() => {
    if (!enabled || firstTouchSent()) return;
    const touch = firstTouch();
    if (touch === undefined) return;
    const site = signupSite();
    send({ touch, ...(site === undefined ? {} : { site }) }).then(markFirstTouchSent, () => {
      // Tried again on the next open.
    });
  }, [send, enabled]);
}
