import { useState } from "react";
import { router, useLocalSearchParams } from "expo-router";
import { useAction } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { SettingsRow } from "../console/settings/rows/SettingsRow";
import type { SettingsIconName } from "../console/settings/rows/settingsDrawings";
import { FlowButton, FlowGroup, FlowPage } from "../flow/Flow";
import { FlowEnd } from "../flow/FlowEnd";
import { firstParam } from "../invite/invite";

/**
 * The two links account mail carries, which work without signing in because
 * each only takes access away:
 *
 *  - `/not-me?token=…` from a new-sign-in email (board k3): signs every device
 *    out and pauses phone sign-in and the texting assistant.
 *  - `/stop-new-email?token=…` from a "new email is being added" notice
 *    (board k4): stops the seven-day wait.
 *
 * Nothing happens on opening the page. Mail scanners open links to check
 * them; only a press acts.
 */
export function NotMeScreen() {
  const report = useAction(api.functions.signInAlerts.reportNotMe);
  return (
    <LinkAction
      testID="not-me"
      title="Wasn't you?"
      rows={[
        ["phone", "Someone signed in with your phone number"],
        ["out", "This signs every device out"],
        ["shield", "Phone sign-in stops, and the assistant stops answering that number", "Until you turn them back on"],
      ]}
      button="This wasn't me"
      done={[
        "You're safe",
        "Every device is signed out, phone sign-in is paused and the assistant has stopped answering that number. Sign in with your email to turn them back on. Then call your carrier: your number may have been moved to someone else's SIM.",
      ]}
      act={async (token) => (await report({ token })).status === "done"}
    />
  );
}

export function StopNewEmailScreen() {
  const cancel = useAction(api.functions.emailRecovery.cancelByLink);
  return (
    <LinkAction
      testID="stop-new-email"
      title="Stop the new email?"
      rows={[
        ["phone", "Someone signed in with your phone number"],
        ["mail", "They asked to add a new email to your Context"],
      ]}
      button="Stop it"
      done={[
        "Stopped",
        "The new email won't be added. Sign in with this email and sign out the devices you don't know, then call your carrier.",
      ]}
      act={async (token) => (await cancel({ token })).status === "cancelled"}
    />
  );
}

function LinkAction(props: {
  testID: string;
  title: string;
  /** What happened and what the press does, a row each. */
  rows: readonly (readonly [SettingsIconName, string, string?])[];
  button: string;
  done: [string, string];
  act: (token: string) => Promise<boolean>;
}) {
  const token = firstParam(useLocalSearchParams<{ token?: string | string[] }>().token);
  const [state, setState] = useState<LinkActionState>(token === null ? "dead" : "idle");

  const press = () => {
    if (token === null) return;
    setState("busy");
    props.act(token).then(
      (ok) => setState(ok ? "done" : "dead"),
      () => setState("idle"),
    );
  };
  return <LinkActionBody {...props} state={state} onPress={press} onLeave={() => router.replace("/login")} />;
}

export type LinkActionState = "idle" | "busy" | "done" | "dead";

function LinkActionBody({
  testID,
  title,
  rows,
  button,
  done,
  state,
  onPress,
  onLeave,
}: Omit<Parameters<typeof LinkAction>[0], "act"> & { state: LinkActionState; onPress: () => void; onLeave: () => void }) {
  if (state === "done" || state === "dead") {
    const [said, next] = state === "done" ? done : ["This link was used or has expired", "Sign in to Context to see who is signed in to your account."];
    return (
      <FlowEnd icon={state === "done" ? "checkCircle" : "link"} title={said} testID={testID} action={{ label: "Open Context", onPress: onLeave }}>
        {next}
      </FlowEnd>
    );
  }
  return (
    <FlowPage title={title} testID={testID} foot={<FlowButton kind="primary" tone="danger" label={button} disabled={state === "busy"} onPress={onPress} testID={`${testID}-act`} />}>
      <FlowGroup>
        {rows.map(([icon, what, more]) => (
          <SettingsRow key={what} icon={icon} title={what} value={more} wrap />
        ))}
      </FlowGroup>
    </FlowPage>
  );
}
