import { FormError } from "../../design/components/Input";
import { StorageChoice } from "../../console/storage/StorageChoice";
import type { ConnectFormValues } from "../../console/storage/connect";
import { FlowButton, FlowFoot, FlowLead } from "../../flow/Flow";
import { ConnectProgress } from "../../onboarding/steps/ConnectProgress";
import { ManagedConfirm } from "../../onboarding/steps/ManagedConfirm";
import { ManagedSettling } from "../../onboarding/steps/ManagedSettling";
import type { ConnectState } from "../../onboarding/verify";
import type { ManagedOffer } from "../../onboarding/useManagedOffer";
import { WORKSPACE_AFTER_PAY } from "../create";
import type { CreateWorkspaceController } from "../useCreateWorkspace";

/**
 * Step 2 — the workspace's bucket.
 *
 * The connect form is the console's, reused rather than rebuilt, for the reason
 * `../../onboarding/steps/StorageStep` gives: the SSRF host rules, the
 * addressing question, and the copy about what happens to the secret would all
 * rot in a second copy.
 *
 * ## The one thing this says that the onboarding version does not
 *
 * **A storage binding belongs to a `workspaceId`, never a `userId`.** This
 * bucket is not the creator's own and is not shared with it: a workspace has
 * its own binding, its own credential envelope, and its own audit trail. People
 * arrive at this screen expecting to point the workspace at the bucket they
 * already connected, and it is worth one sentence to say that a separate bucket
 * is the design rather than an oversight — the whole point is that revoking a
 * workspace's credential leaves the creator's own untouched, and vice versa.
 *
 * ## Storage we run leaves the flow
 *
 * The managed card is drawn here exactly as it is in first run — a workspace
 * is the billable unit, so there was never a reason for this step to be the
 * one place it could not be chosen. What differs is where paying lands:
 * `useCreateWorkspace` starts the checkout with `origin: "settings"`, so
 * Stripe returns to the workspace's own Premium section rather than to a flow
 * that lives in component state. `WORKSPACE_AFTER_PAY` is that sentence, on
 * the confirmation screen, before the press.
 */
export function WorkspaceStorageStep({ controller }: { controller: CreateWorkspaceController }) {
  return (
    <WorkspaceStorageStepBody
      connectState={controller.connectState}
      slug={controller.created?.slug ?? "the workspace"}
      connect={controller.connect}
      managed={controller.managed}
      onSkip={controller.skipStorage}
      onContinuePast={controller.continuePastStorage}
    />
  );
}

/**
 * The step with its data already resolved — what the suite drives, exactly as
 * `StorageStepBody` is.
 */
export function WorkspaceStorageStepBody({
  connectState,
  slug,
  connect,
  managed,
  onSkip,
  onContinuePast,
}: {
  connectState: ConnectState;
  /** The claimed handle, or a stand-in before the claim has come back. */
  slug: string;
  connect: (values: ConnectFormValues) => Promise<{ status: string }>;
  /** Absent where this deployment cannot provide managed storage. */
  managed: ManagedOffer | null;
  onSkip: () => void;
  onContinuePast: () => void;
}) {
  const busy = connectState.kind === "binding" || connectState.kind === "verifying";

  if (managed?.mode === "settling") {
    return (
      <ManagedSettling
        state={{
          paid: managed.paid,
          free: managed.startedFree || !managed.selling,
          stagingFreeStorage: managed.status?.stagingFreeStorage,
          storageReady: connectState.kind === "connected",
          slow: managed.slow,
          failure: managed.provisionFailure,
        }}
        contextName={`@${slug}`}
        onUseOwnStorage={managed.back}
        onRetry={managed.retry}
      />
    );
  }

  // The confirm screen is a payment step: dormant while nothing is sold.
  if (managed !== null && managed.mode === "confirm" && managed.status !== null && managed.selling) {
    return (
      <ManagedConfirm
        status={managed.status}
        contextName={`@${slug}`}
        state={managed.session}
        failure={managed.failure}
        afterPay={WORKSPACE_AFTER_PAY}
        onToggle={managed.toggle}
        onContinue={managed.proceed}
        onBack={managed.back}
      />
    );
  }

  return (
    <>
      {connectState.kind === "connected" ? null : (
        <FlowLead>
          <StorageChoice
            connect={connect}
            ours={managed?.ours ?? undefined}
            managed={
              managed === null || !managed.selling || managed.paid || !managed.available
                ? undefined
                : { price: managed.price, founding: managed.founding, stagingFreeStorage: managed.status?.stagingFreeStorage, onChoose: managed.choose }
            }
            ownTitle="Another bucket"
          />
        </FlowLead>
      )}
      <ConnectProgress state={connectState} />
      {managed?.failure ? <FormError headline="Storage setup did not finish" next={managed.failure} /> : null}

      <FlowFoot>
        {connectState.kind === "failed" || connectState.kind === "timeout" ? (
          <FlowButton label="Carry on" accessibilityLabel="Continue without a verified bucket" onPress={onContinuePast} testID="workspace-storage-continue" />
        ) : null}
        {connectState.kind === "connected" ? null : <FlowButton label="Later" accessibilityLabel="Do this later" disabled={busy} onPress={onSkip} testID="workspace-storage-skip" />}
      </FlowFoot>
    </>
  );
}
