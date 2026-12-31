import { useEffect, useRef } from "react";
import { FormError } from "../../design/components/Input";
import { Loading } from "../../design/components/Loading";
import { FlowButton, FlowFoot, FlowNote } from "../../flow/Flow";
import { ManagedConfirm } from "../../onboarding/steps/ManagedConfirm";
import type { ManagedOffer } from "../../onboarding/useManagedOffer";
import { WORKSPACE_AFTER_PAY } from "../create";
import type { CreateWorkspaceController } from "../useCreateWorkspace";

export function WorkspaceStorageStep({ controller }: { controller: CreateWorkspaceController }) {
  if (!controller.created) return null;
  return <WorkspaceStorageStepBody slug={controller.created.slug} managed={controller.managed} onSkip={controller.skipStorage} />;
}

export function WorkspaceStorageStepBody({ slug, managed, onSkip }: {
  slug: string;
  managed: ManagedOffer;
  onSkip: () => void;
}) {
  // The user has already chosen Cloud. Only a paid checkout requires another decision.
  const started = useRef(false);
  const start = managed.ours?.onChoose;
  const provisioning = managed.status?.managedProvisioning;
  const waiting = managed.mode === "settling" || managed.startingFree || provisioning === "running" || managed.status?.storageIsManaged;
  useEffect(() => {
    if (!start || started.current || waiting || managed.failure || managed.provisionFailure) return;
    started.current = true;
    start();
  }, [start, waiting, managed.failure, managed.provisionFailure]);

  if (managed.mode === "confirm" && managed.status && managed.selling) {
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

  const failure = managed.provisionFailure;
  const retry = failure ? (failure.canRetry ? managed.retry : undefined) : start;
  if (!failure && !managed.failure && (waiting || start || managed.answered === false)) {
    return (
      <>
        <Loading words="Setting up Context Cloud" />
        {managed.slow ? <FlowNote>Still working. This can take up to 2 minutes.</FlowNote> : null}
      </>
    );
  }

  const paid = !failure && !start && managed.available && managed.selling && !managed.paid;
  return (
    <>
      {paid ? <FlowNote>Context Cloud for @{slug} costs {managed.price}.</FlowNote> : (
        <FormError
          headline="Couldn’t set up Context Cloud"
          next={managed.failure ?? (retry ? "Your workspace is saved. Try again." : "You can finish setup in workspace settings.")}
        />
      )}
      <FlowFoot>
        {paid ? <FlowButton kind="primary" label="Review plan" onPress={managed.choose} testID="choose-managed" />
          : retry ? <FlowButton kind="primary" label="Try again" onPress={retry} testID="workspace-cloud-retry" /> : null}
        <FlowButton label="Later" onPress={onSkip} testID="workspace-storage-skip" />
      </FlowFoot>
    </>
  );
}
