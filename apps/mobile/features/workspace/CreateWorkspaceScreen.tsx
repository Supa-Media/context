import { useState, type ReactNode } from "react";
import { useRouter } from "expo-router";
import { backOrConsole } from "../app/backOr";
import { browseHref, settingsHref } from "../console/nav";
import type { WorkspaceLocationId } from "./locationProps";
import { canHostLocally } from "../console/storage/useLocalHosting";
import { WorkspaceLocation } from "./WorkspaceLocationEntry";
import { FlowPage, type FlowBar } from "../flow/Flow";
import { workspaceStepProgress, workspaceStepTitle, type WorkspaceFlowShape, type WorkspaceStepKey } from "./create";
import { useCreateWorkspace, type CreateWorkspaceController } from "./useCreateWorkspace";
import { WorkspaceDoneStep } from "./steps/WorkspaceDoneStep";
import { lazyView } from "../app/lazyView";
import { WorkspaceLayoutStep } from "./steps/WorkspaceLayoutStep";
import { WorkspaceNameStep } from "./steps/WorkspaceNameStep";
import { WorkspacePeopleStep } from "./steps/WorkspacePeopleStep";
import { LocalWorkspaceStep } from "./steps/LocalWorkspaceStep";
import { WorkspaceStorageStep } from "./steps/WorkspaceStorageStep";

const WorkspaceImageStep: typeof import("./steps/WorkspaceImageStep").WorkspaceImageStep =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./WorkspacePictures").then((m) => m.WorkspaceImageStep))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./steps/WorkspaceImageStep").WorkspaceImageStep;

export function CreateWorkspaceScreen() {
  const router = useRouter();
  const [location, setLocation] = useState<WorkspaceLocationId>("cloud");
  const [naming, setNaming] = useState(false);
  const local = location === "mac";
  const controller = useCreateWorkspace(local);
  const leave = () => backOrConsole(router);
  const choosing = canHostLocally() && controller.step === "name" && !controller.creating;
  if (choosing && !naming) {
    return (
      <WorkspaceLocation
        onLeave={leave}
        value={location}
        onChange={setLocation}
        onContinue={() => setNaming(true)}
      />
    );
  }
  const slug = controller.created?.slug;
  const open = () => router.replace(slug === undefined ? "/console" : browseHref(slug));

  return (
    <CreateWorkspaceChrome
      step={controller.step}
      shape={controller.shape}
      displayName={controller.created?.displayName}
      back={choosing ? () => setNaming(false) : controller.back}
      onClose={controller.creating || controller.step === "done" ? undefined : slug === undefined ? leave : open}
    >
      {local && controller.created ? (
        <LocalWorkspaceStep workspace={controller.created} onOpen={open} />
      ) : (
        <StepBody
          controller={controller}
          onOpenWorkspace={open}
          onOpenPeople={() => router.replace(slug === undefined ? "/console" : settingsHref(slug, "sharing"))}
        />
      )}
    </CreateWorkspaceChrome>
  );
}

/**
 * The page around a step. Separated from the screen for `WelcomeChrome`'s
 * reason: it can be rendered, and looked at, without a session or a deployment.
 *
 * Back is drawn only where it can really go back (`workspaceStepBefore`);
 * otherwise the ✕ leaves, to the workspace once there is one.
 */
export function CreateWorkspaceChrome({
  step,
  shape,
  displayName,
  back = null,
  onClose,
  children,
}: {
  step: WorkspaceStepKey;
  shape: WorkspaceFlowShape;
  displayName?: string;
  back?: (() => void) | null;
  onClose?: () => void;
  children: ReactNode;
}) {
  const progress = workspaceStepProgress(step, shape);
  const bar: FlowBar = {
    ...(back === null ? { onClose, closeTestID: "workspace-new-close" } : { back: { label: "Back", onPress: back, testID: "workspace-new-back" } }),
    ...(progress === null ? {} : { progress: `${progress.index} of ${progress.total}` }),
  };
  return (
    <FlowPage title={workspaceStepTitle(step, displayName, shape)} bar={bar}>
      {children}
    </FlowPage>
  );
}

function StepBody({
  controller,
  onOpenWorkspace,
  onOpenPeople,
}: {
  controller: CreateWorkspaceController;
  onOpenWorkspace: () => void;
  onOpenPeople: () => void;
}) {
  switch (controller.step) {
    case "name":
      return <WorkspaceNameStep controller={controller} />;
    case "storage":
      return <WorkspaceStorageStep controller={controller} />;
    case "layout":
      return <WorkspaceLayoutStep controller={controller} />;
    case "image":
      return <WorkspaceImageStep controller={controller} />;
    case "people":
      return <WorkspacePeopleStep controller={controller} />;
    case "done":
      return <WorkspaceDoneStep controller={controller} onOpenWorkspace={onOpenWorkspace} onOpenPeople={onOpenPeople} />;
  }
}
