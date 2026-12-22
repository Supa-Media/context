/**
 * Choosing storage from Settings, and importing a vault once it is live.
 *
 * Split out of `panes/SettingsPane.tsx`. Billing is optional in render
 * fixtures and self-hosted builds, so each wrapper renders the plain chooser
 * when there is no Convex client and the managed-storage offer when there is.
 */

import { useState } from "react";
import { View } from "react-native";
import { useConvex, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import type { StorageActions } from "../types";
import { RowButton, RowDetail, SettingsRow } from "../settings/rows/SettingsRow";
import { StorageChoice } from "./StorageChoice";
import { VaultImport } from "./VaultImport";
import { useManagedOffer } from "../../onboarding/useManagedOffer";
import { ManagedConfirm } from "../../onboarding/steps/ManagedConfirm";
import { ManagedSettling } from "../../onboarding/steps/ManagedSettling";

/** Billing is optional in render fixtures and self-hosted builds. */
export function SettingsStorageChoice({
  workspaceId,
  contextName,
  connect,
  onCancel,
}: {
  workspaceId: string;
  contextName: string;
  connect: StorageActions["connect"];
  onCancel?: () => void;
}) {
  const client = useConvex();
  if (client === undefined) {
    return <StorageChoice connect={connect} onCancel={onCancel} />;
  }
  return (
    <SettingsStorageChoiceLive
      workspaceId={workspaceId as Id<"workspaces">}
      contextName={contextName}
      connect={connect}
      onCancel={onCancel}
    />
  );
}

function SettingsStorageChoiceLive({
  workspaceId,
  contextName,
  connect,
  onCancel,
}: {
  workspaceId: Id<"workspaces">;
  contextName: string;
  connect: StorageActions["connect"];
  onCancel?: () => void;
}) {
  const managed = useManagedOffer({ workspaceId, returned: null, origin: "settings" });

  if (managed.mode === "settling") {
    return (
      <ManagedSettling
        state={{
          paid: managed.paid,
          stagingFreeStorage: managed.status?.stagingFreeStorage,
          free: managed.startedFree || !managed.selling,
          storageReady: managed.status?.managedProvisioning === "ready",
          slow: managed.slow,
          failure: managed.provisionFailure,
        }}
        contextName={contextName}
        onUseOwnStorage={managed.back}
        onRetry={managed.retry}
      />
    );
  }

  // The confirm screen is a payment step: dormant while nothing is sold.
  if (managed.mode === "confirm" && managed.status !== null && managed.selling) {
    return (
      <ManagedConfirm
        status={managed.status}
        contextName={contextName}
        state={managed.session}
        failure={managed.failure}
        onToggle={managed.toggle}
        onContinue={managed.proceed}
        onBack={managed.back}
      />
    );
  }

  return (
    <StorageChoice
      connect={connect}
      onCancel={onCancel}
      ours={managed.ours ?? undefined}
      managed={!managed.selling || managed.paid || !managed.available ? undefined : {
        price: managed.price,
        founding: managed.founding,
        onChoose: managed.choose,
      }}
    />
  );
}

/** Existing owners get the same create-only importer after storage is live. */
export function SettingsVaultImport({ workspaceId }: { workspaceId: string }) {
  const client = useConvex();
  return client === undefined ? null : <VaultImportRow workspaceId={workspaceId as Id<"workspaces">} />;
}

function VaultImportRow({ workspaceId }: { workspaceId: Id<"workspaces"> }) {
  const job = useQuery(api.functions.files.latestVaultImportJob, { workspaceId });
  // An import that stopped partway has something to finish, so it opens itself.
  const unfinished = job !== undefined && job !== null && job.status !== "complete";
  const [asked, setAsked] = useState<boolean | null>(null);
  const open = asked ?? unfinished;
  return (
    <>
      <SettingsRow
        icon="folder"
        title="Obsidian vault"
        value="Bring your notes in"
        control={
          <RowButton
            label={open ? "Close" : "Import"}
            expanded={open}
            accessibilityLabel={open ? "Close the vault import" : "Import an Obsidian vault"}
            onPress={() => setAsked(!open)}
            testID="settings-vault-open"
          />
        }
      />
      {/* Closing hides it and never unmounts it: an import in progress carries on. */}
      {open || asked !== null ? (
        <View style={open ? null : { display: "none" }}>
          <RowDetail>
            <VaultImport workspaceId={workspaceId} existingData testIDPrefix="settings-vault" />
          </RowDetail>
        </View>
      ) : null}
    </>
  );
}
