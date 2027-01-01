import { useState, useRef } from "react";
import { WorkspaceLocation } from "../../workspace/WorkspaceLocationEntry";
import type { WorkspaceLocationId } from "../../workspace/locationProps";
import { useConvex } from "convex/react";
import type { Id } from "@context/convex/_generated/dataModel";
import { SettingsGroup, SettingsRow, RowButton } from "../settings/rows/SettingsRow";
import { useManagedOffer } from "../../onboarding/useManagedOffer";
import { ManagedConfirm } from "../../onboarding/steps/ManagedConfirm";
import { EXPERIMENTAL } from "./hosting/experimental";
import { canHostLocally, useLocalHosting } from "./useLocalHosting";
import { useHostingConnection } from "./useHostingConnection";

type Props = { workspaceId: string; contextName: string; owner: boolean };

/** Where a workspace with nowhere to keep notes will live. One that already lives somewhere is `hosting/HostingSection`. */
export function WorkspaceHosting({ workspaceId, contextName, owner }: Props) {
  const client = useConvex();
  if (!owner || !client) {
    return <SettingsGroup><SettingsRow icon="drive" title="Nowhere to keep notes yet"
      value="Ask its owner to choose where it lives." wrap /></SettingsGroup>;
  }
  if (canHostLocally()) return <Cloud workspaceId={workspaceId} contextName={contextName} chooseHost />;
  return (
    <SettingsGroup title={`Where ${contextName} will live`}>
      <Cloud workspaceId={workspaceId} contextName={contextName} />
      <SettingsRow icon="device" title="A computer" tag={EXPERIMENTAL} wrap value="To keep it on a computer, open this page in the Context app there." />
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
    value={message ?? "Open it from any device, any time."}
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
      fail(native ? "This computer couldn’t finish setup. Keep Context in front and try again. If it fails, reconnect this computer with the owner’s account." :
        status === 409 ? "Only an empty workspace without a cloud plan or existing storage can start here." :
        status === 403 ? "The primary owner must set up this computer." :
        "Couldn’t set this computer up. Context couldn’t confirm it’s yours. Try again.");
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return <WorkspaceLocation embedded value={choice} onChange={select} onContinue={choose}
    busy={busy} continueDisabled={local ? !!mac && !mac.connect : !cloud} message={local ? mac?.message ?? failure : message}
    action={busy ? "Opening…" : mac?.label ?? (local ? failure ? "Try again" : "Start on this computer" : "Start in the cloud")} />;
}
