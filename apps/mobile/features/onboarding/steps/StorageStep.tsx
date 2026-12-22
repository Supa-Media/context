import { FormError } from "../../design/components/Input";
import { StorageChoice } from "../../console/storage/StorageChoice";
import type { ConnectFormValues } from "../../console/storage/connect";
import { FlowButton, FlowFoot, FlowLead } from "../../flow/Flow";
import type { ConnectState } from "../verify";
import type { ManagedOffer } from "../useManagedOffer";
import type { OnboardingController } from "../useOnboarding";
import { ConnectProgress } from "./ConnectProgress";
import { ManagedConfirm } from "./ManagedConfirm";
import { ManagedSettling } from "./ManagedSettling";
import { PointAtBucket } from "./PointAtBucket";

/**
 * Step 2 — where the notes live.
 *
 * The connect form is the console's, reused rather than rebuilt: the SSRF host
 * rules, the addressing question that only appears when it is genuinely a
 * question, and the copy about what happens to the secret are all things that
 * would rot in a second copy.
 *
 * What this step adds is the things onboarding needs and the console does not.
 * First, the probe's progress — `bindStorage` returns as soon as the row is
 * written, so "connected" is a thing that happens a moment later, on the
 * subscription, and a first-run screen that just went quiet at that point would
 * read as broken. Second, the way out: **"I'll do this later" is a real
 * answer.** A context with no binding is a state the schema supports, and a
 * credential form is a hostile place to trap somebody thirty seconds into their
 * first session — they may not have made the bucket yet.
 *
 * ## Managed storage, and the two screens behind it
 *
 * Somebody can either bring storage they control or ask Context to run it.
 * The managed path is only drawn where the deployment can
 * actually deliver that (`useManagedOffer`), and pressing it does not go
 * straight to Stripe — `ManagedConfirm` states the price, the billable unit
 * and the exit promise first, because an outward, irreversible step is owed a
 * screen that says all of it at once. Coming back from Stripe lands here too,
 * in `ManagedSettling`.
 */
export function StorageStep({ controller }: { controller: OnboardingController }) {
  return (
    <StorageStepBody
      connectState={controller.connectState}
      contextName={controller.claimed === null ? "this context" : `@${controller.claimed.slug}`}
      connect={controller.connect}
      managed={controller.managed}
      storageReady={controller.connectState.kind === "connected"}
      onSkip={controller.skipStorage}
      onContinuePast={controller.continuePastStorage}
      route={controller.shape.route}
      onPickFree={controller.forkOffer?.kind === "free" ? controller.pickManaged : undefined}
    />
  );
}

/**
 * The step with its data already resolved — what the suite and the browser
 * fixture drive, exactly as `StorageChoiceBody` is.
 */
export function StorageStepBody({
  connectState,
  contextName,
  connect,
  managed,
  storageReady,
  onSkip,
  onContinuePast,
  route,
  onPickFree,
}: {
  /** "byo" draws B1-01 — the person already said "I have a bucket" on the fork. */
  route?: "byo" | "managed";
  /** Back to the free bucket from B1-01, where it is on offer. */
  onPickFree?: () => void;
  connectState: ConnectState;
  contextName: string;
  connect: (values: ConnectFormValues) => Promise<{ status: string }>;
  /** Absent where this deployment cannot provide managed storage. */
  managed: ManagedOffer | null;
  storageReady: boolean;
  onSkip: () => void;
  onContinuePast: () => void;
}) {
  const busy = connectState.kind === "binding" || connectState.kind === "verifying";

  if (managed !== null && managed.mode === "settling") {
    return (
      <ManagedSettling
        state={{
          paid: managed.paid,
          stagingFreeStorage: managed.status?.stagingFreeStorage,
          free: managed.startedFree || !managed.selling,
          storageReady,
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
  if (managed !== null && managed.mode === "confirm" && managed.status !== null && managed.selling) {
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
    <>
      {connectState.kind === "connected" ? null : route === "byo" ? (
        <PointAtBucket connect={connect} onPickFree={onPickFree} />
      ) : (
        <FlowLead>
          <StorageChoice
            connect={connect}
            ours={managed?.ours ?? undefined}
            managed={
              managed === null || !managed.selling || managed.paid || !managed.available
                ? undefined
                : { price: managed.price, founding: managed.founding, stagingFreeStorage: managed.status?.stagingFreeStorage, onChoose: managed.choose }
            }
          />
        </FlowLead>
      )}
      <ConnectProgress state={connectState} />
      {managed?.failure ? <FormError headline="Storage setup did not finish" next={managed.failure} /> : null}

      <FlowFoot>
        {connectState.kind === "failed" || connectState.kind === "timeout" ? (
          <FlowButton label="Carry on" accessibilityLabel="Continue without a verified bucket" onPress={onContinuePast} testID="welcome-storage-continue" />
        ) : null}
        {connectState.kind === "connected" ? null : <FlowButton label="Later" accessibilityLabel="Do this later" disabled={busy} onPress={onSkip} testID="welcome-storage-skip" />}
      </FlowFoot>
    </>
  );
}
