import { useEffect, useRef, useState } from "react";
import { useLocalHosting } from "../../console/storage/useLocalHosting";
import { FormError } from "../../design/components/Input";
import { Loading } from "../../design/components/Loading";
import { FlowButton, FlowFoot } from "../../flow/Flow";
import type { CreatedWorkspace } from "../useCreateWorkspace";

export function LocalWorkspaceStep({ workspace, onOpen }: {
  workspace: CreatedWorkspace;
  onOpen: () => void;
}) {
  const host = useLocalHosting();
  const [failed, setFailed] = useState(false);
  // Replaying the effect must not request approval or start the server twice.
  const attempt = useRef<Promise<void> | null>(null);
  useEffect(() => {
    if (failed) return;
    let active = true;
    attempt.current ??= host(workspace.workspaceId);
    void attempt.current.then(
      () => { if (active) onOpen(); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, [failed, host, onOpen, workspace.workspaceId]);

  if (!failed) return <Loading words="Setting up this computer" />;
  return (
    <>
      <FormError headline="Couldn’t set up this computer" next={`@${workspace.slug} is saved. Try again on this computer.`} />
      <FlowFoot>
        <FlowButton kind="primary" label="Try again" testID="workspace-local-retry" onPress={() => {
          attempt.current = null;
          setFailed(false);
        }} />
      </FlowFoot>
    </>
  );
}
