import { useConvex } from "convex/react";
import type { Id } from "@context/convex/_generated/dataModel";
import { SettingsGroup, SettingsRow, RowButton } from "../settings/rows/SettingsRow";
import { useManagedOffer } from "../../onboarding/useManagedOffer";
import { ManagedConfirm } from "../../onboarding/steps/ManagedConfirm";
import { canHostLocally } from "./useLocalHosting";
import { LocalHostingRow } from "./LocalHostingRow";

type Props = { workspaceId: string; contextName: string; owner: boolean; local: boolean };

export function WorkspaceHosting({ workspaceId, contextName, owner, local }: Props) {
  const client = useConvex();
  if (!owner || !client) {
    return <SettingsGroup><SettingsRow icon="drive" title={local ? "Local Server" : "Hosting"}
      value={local ? "Open this workspace on its host Mac. Remote access isn’t available yet." : "Only the owner can choose hosting."} wrap /></SettingsGroup>;
  }
  const mac = canHostLocally();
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

function Cloud({ workspaceId, contextName }: Pick<Props, "workspaceId" | "contextName">) {
  const offer = useManagedOffer({ workspaceId: workspaceId as Id<"workspaces">, returned: null, origin: "settings" });
  if (offer.mode === "confirm" && offer.status && offer.selling) {
    return <ManagedConfirm status={offer.status} contextName={contextName} state={offer.session}
      failure={offer.failure} onToggle={offer.toggle} onContinue={offer.proceed} onBack={offer.back} />;
  }
  const loading = !offer.status || offer.startingFree || offer.mode === "settling";
  const start = offer.ours?.onChoose ?? (offer.selling && !offer.paid && offer.available ? offer.choose : undefined);
  const failure = offer.provisionFailure;
  return <SettingsRow icon="drive" title="Context Cloud" wrap
    value={failure?.title ?? (offer.mode === "settling" ? "Setting up Context Cloud…" : !offer.status ? "Checking availability…" :
      start ? "Hosted by Context. Available even when your Mac is offline." : "Cloud hosting is unavailable for this workspace.")}
    control={failure?.canRetry ? <RowButton label="Try again" onPress={offer.retry} /> :
      start && !loading ? <RowButton label="Choose" accessibilityLabel="Choose Context Cloud" onPress={start} /> : undefined} />;
}
