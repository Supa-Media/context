import { useState, useRef } from "react";
import { WorkspaceLocation } from "../../workspace/WorkspaceLocationEntry";
import type { WorkspaceLocationId } from "../../workspace/locationProps";
import { useConvex } from "convex/react";
import type { Id } from "@context/convex/_generated/dataModel";
import { SettingsGroup, SettingsRow, RowButton } from "../settings/rows/SettingsRow";
import { useManagedOffer } from "../../onboarding/useManagedOffer";
import { ManagedConfirm } from "../../onboarding/steps/ManagedConfirm";
import { canHostLocally, useLocalHosting } from "./useLocalHosting";
import { useHostingConnection } from "./useHostingConnection";
import { LocalHostingRow } from "./LocalHostingRow";

type Props = { workspaceId: string; contextName: string; owner: boolean; local: boolean };

export function WorkspaceHosting({ workspaceId, contextName, owner, local }: Props) {
  const client = useConvex();
  if (!owner || !client) {
    return <SettingsGroup><SettingsRow icon="drive" title={local ? "Local Server" : "Hosting"}
      value={local ? "Ask the owner to share notes from the host Mac." : "Only the owner can choose hosting."} wrap /></SettingsGroup>;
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
  const mac = useHostingConnection(local);
  async function choose() {
    if (running.current) return;
    if (!local) return cloud?.();
    if (mac) return mac.connect?.();
    running.current = true;
    setBusy(true);
    fail(undefined);
    try {
      await host(workspaceId);
    } catch (error) {
      const status = error instanceof Error && "hostingStatus" in error && error.hostingStatus;
      const native = error instanceof Error && "macPairing" in error;
      fail(native ? "This Mac couldn’t finish setup. Keep Context in front and try again. If it fails, reconnect this Mac with the owner’s account." :
        status === 409 ? "Only an empty workspace without a cloud plan or existing storage can move here." :
        status === 403 ? "The primary owner must set up this Mac." :
        "Couldn’t start Local Server. Context couldn’t confirm workspace approval. Try again.");
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return <WorkspaceLocation embedded value={choice} onChange={select} onContinue={choose}
    busy={busy} continueDisabled={local ? !!mac && !mac.connect : !cloud} message={local ? mac?.message ?? failure : message}
    action={busy ? "Opening…" : mac?.label ?? (local ? failure ? "Try again" : "Use this Mac" : "Continue")} />;
}
