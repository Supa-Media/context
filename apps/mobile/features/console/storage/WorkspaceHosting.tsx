import { useState, useRef } from "react";
import { WorkspaceLocation } from "../../workspace/WorkspaceLocation";
import type { WorkspaceLocationId } from "../../workspace/locationProps";
import { useConvex } from "convex/react";
import type { Id } from "@context/convex/_generated/dataModel";
import { SettingsGroup, SettingsRow, RowButton } from "../settings/rows/SettingsRow";
import { useManagedOffer } from "../../onboarding/useManagedOffer";
import { ManagedConfirm } from "../../onboarding/steps/ManagedConfirm";
import { canHostLocally, useLocalHosting } from "./useLocalHosting";
import { LocalHostingRow } from "./LocalHostingRow";

type Props = { workspaceId: string; contextName: string; owner: boolean; local: boolean };

export function WorkspaceHosting({ workspaceId, contextName, owner, local }: Props) {
  const client = useConvex();
  if (!owner || !client) {
    return <SettingsGroup><SettingsRow icon="drive" title={local ? "Local Server" : "Hosting"}
      value={local ? "Open this workspace on its host Mac. Remote access isn’t available yet." : "Only the owner can choose hosting."} wrap /></SettingsGroup>;
  }
  const mac = canHostLocally();
  if (mac && !local) return <Cloud workspaceId={workspaceId} contextName={contextName} chooseHost />;
  return (
    <SettingsGroup>
      {!local && <Cloud workspaceId={workspaceId} contextName={contextName} />}
      {mac ? <LocalHostingRow workspaceId={workspaceId} local={local} /> : (
        <SettingsRow icon="device" title="Local Server" wrap
          value={local ? "Open this workspace on its host Mac." : "To host here, open this workspace in the latest Context for Mac."} />
      )}
    </SettingsGroup>
  );
}

function Cloud({ workspaceId, contextName, chooseHost }: Pick<Props, "workspaceId" | "contextName"> & { chooseHost?: boolean }) {
  const offer = useManagedOffer({ workspaceId: workspaceId as Id<"workspaces">, returned: null, origin: "settings" });
  if (offer.mode === "confirm" && offer.status && offer.selling) {
    return <ManagedConfirm status={offer.status} contextName={contextName} state={offer.session}
      failure={offer.failure} onToggle={offer.toggle} onContinue={offer.proceed} onBack={offer.back} />;
  }
  const pending = offer.startingFree || offer.mode === "settling" || offer.session === "opening" ||
    offer.status?.managedProvisioning === "running";
  const start = offer.ours?.onChoose ?? (offer.selling && !offer.paid && offer.available ? offer.choose : undefined);
  const failure = offer.provisionFailure;
  const message = failure?.title ?? offer.failure ?? (pending ? "Setting up Context Cloud…" :
    !offer.status ? (offer.answered ? "Couldn’t check Context Cloud. Reopen hosting settings to try again." : "Checking availability…") :
    !start ? "Cloud hosting is unavailable for this workspace." : undefined);
  const choose = failure ? (failure.canRetry ? offer.retry : undefined) : !pending && offer.status ? start : undefined;
  if (chooseHost && !pending && !failure && !offer.paid) {
    return <ExistingChoice workspaceId={workspaceId} cloud={choose} message={message} />;
  }
  return <SettingsRow icon="drive" title="Context Cloud" wrap
    value={message ?? "Hosted by Context. Available even when your Mac is offline."}
    control={choose ? <RowButton label={failure || offer.failure ? "Try again" : "Choose"}
      accessibilityLabel="Choose Context Cloud" onPress={choose} /> : undefined} />;
}

function ExistingChoice({ workspaceId, cloud, message }: {
  workspaceId: string; cloud?: () => void; message?: string;
}) {
  const [choice, select] = useState<WorkspaceLocationId>("cloud");
  const [busy, setBusy] = useState(false);
  const [failure, fail] = useState<string>();
  const host = useLocalHosting();
  const running = useRef(false);
  const local = choice === "mac";
  async function choose() {
    if (running.current) return;
    if (!local) return cloud?.();
    running.current = true;
    setBusy(true);
    fail(undefined);
    try {
      await host(workspaceId);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "";
      fail(reason === "already_hosted" ? "Only an empty workspace without a cloud plan or existing storage can move here." :
        reason === "owner_required" ? "The primary owner must set up this Mac." :
        "Couldn’t start Local Server. Check your connection and sign in to the same account on this Mac.");
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return <WorkspaceLocation embedded value={choice} onChange={select} onContinue={choose}
    busy={busy} continueDisabled={!local && !cloud} message={local ? failure : message}
    action={busy ? "Opening…" : local ? failure ? "Try again" : "Use this Mac" : "Continue"} />;
}
