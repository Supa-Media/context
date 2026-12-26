import { useState } from "react";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { recoveryDate, signedInWhen } from "../../../account/emailProofText";
import { RowButton, RowProblem, SettingsGroup, SettingsRow } from "../rows/SettingsRow";

/**
 * The devices signed in (board k3's footer), with the two states account safety can
 * leave behind: phone sign-in paused by "This wasn't me", and a new email
 * waiting out its seven days (board k4). Signing other devices out, turning
 * phone sign-in back on and stopping the wait from here all need an emailed
 * code; the server asks, and `EmailProofHost` shows the box.
 */
export function AccountSafetyCard({
  onSignOutEverywhere,
}: {
  /**
   * Signs every device out, this one included (`useSignOutFlow`): it asks
   * about unsent work, has the server end every session, then leaves. Absent
   * where there is no session to end, and then the row is not drawn.
   */
  onSignOutEverywhere?: (signOutEveryDevice: () => Promise<unknown>) => Promise<void>;
}) {
  const { isAuthenticated } = useConvexAuth();
  const sessions = useQuery(api.functions.emailProof.mySessions, isAuthenticated ? {} : "skip");
  const pause = useQuery(api.functions.signInAlerts.myPhonePause, isAuthenticated ? {} : "skip");
  const recovery = useQuery(api.functions.emailRecovery.myEmailRecovery, isAuthenticated ? {} : "skip");
  const signOutOthers = useMutation(api.functions.emailProof.signOutOthers);
  const signOutEverywhere = useMutation(api.functions.emailProof.signOutEverywhere);
  const resume = useMutation(api.functions.signInAlerts.resumePhoneSignIn);
  const stopRecovery = useMutation(api.functions.emailRecovery.cancelMine);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (failure) {
      const message = (failure as { data?: { message?: string } })?.data?.message;
      setError(message ?? "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const others = (sessions ?? []).filter((session) => !session.current);

  // An empty answer means this device’s session has ended. Keep the rest of
  // the account screen in place until the sign-in transition completes.
  if (sessions?.length === 0) return null;

  return (
    <SettingsGroup title="Devices" testID="account-safety">
      {sessions === undefined ? (
        <SettingsRow icon="device" title="This device" value="Loading" />
      ) : (
        sessions.map((session, index) => (
          <SettingsRow
            key={session.id}
            icon={/iphone|ipad|android/i.test(session.label ?? "") ? "phone" : "device"}
            title={session.current ? "This device" : (session.label ?? "Another device")}
            value={session.current && session.label ? `${session.label} · ${signedInWhen(session.signedInAt)}` : signedInWhen(session.signedInAt)}
            control={
              session.current ? null : (
                <RowButton
                  label="Sign out"
                  accessibilityLabel={`Sign out ${sessionTitle(session)}`}
                  disabled={busy}
                  onPress={() => void run(() => signOutOthers({ session: session.id as Id<"authSessions"> }))}
                  testID={`account-session-sign-out-${index}`}
                />
              )
            }
          />
        ))
      )}
      {others.length > 1 ? (
        <SettingsRow
          icon="out"
          title="Every other device"
          value="Needs a code from your email"
          control={
            <RowButton label="Sign out" accessibilityLabel="Sign out every other device" disabled={busy} onPress={() => void run(() => signOutOthers({}))} testID="account-sign-out-others" />
          }
        />
      ) : null}
      {/*
        Every device, this one too (Dev2, 2026-11-16). Only once another
        device is listed: with this one alone it is the home's plain Sign out.
      */}
      {onSignOutEverywhere !== undefined && others.length > 0 ? (
        <SettingsRow
          icon="out"
          title="Everywhere"
          value="This device too"
          control={
            <RowButton
              label="Sign out"
              accessibilityLabel="Sign out everywhere"
              disabled={busy}
              onPress={() => void run(() => onSignOutEverywhere(() => signOutEverywhere({})))}
              testID="account-sign-out-everywhere"
            />
          }
        />
      ) : null}
      {pause?.paused ? (
        <SettingsRow
          icon="phone"
          title="Phone sign-in is paused"
          value={'Someone pressed "This wasn\'t me". Your number can\'t sign in or text Tex.'}
          wrap
          control={<RowButton label="Turn on" accessibilityLabel="Turn phone sign-in back on" disabled={busy} onPress={() => void run(() => resume({}))} testID="account-phone-resume" />}
          testID="account-phone-paused"
        />
      ) : null}
      {recovery ? (
        <SettingsRow
          icon="mail"
          title={recovery.email}
          value={`Will be added on ${recoveryDate(recovery.finishesAt)}`}
          control={<RowButton label="Stop it" accessibilityLabel={`Stop adding ${recovery.email}`} disabled={busy} onPress={() => void run(() => stopRecovery({}))} testID="account-email-stop" />}
          testID="account-email-waiting"
        />
      ) : null}
      {error === null ? null : <RowProblem>{error}</RowProblem>}
    </SettingsGroup>
  );
}

/** "This device · Chrome on Mac": the label the device reported, never its id (sign-in alerts, SUPA-5). */
export function sessionTitle(session: { current: boolean; label?: string }): string {
  const which = session.current ? "This device" : "Another device";
  return session.label ? `${which} · ${session.label}` : which;
}
