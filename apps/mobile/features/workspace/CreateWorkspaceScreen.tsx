import { useState, type ReactNode } from "react";
import { Platform } from "react-native";
import { getDesktopBridge } from "@context/desktop-bridge";
import { useRouter } from "expo-router";
import { backOrConsole } from "../app/backOr";
import { browseHref, settingsHref } from "../console/nav";
import { WorkspaceLocation } from "./WorkspaceLocation";
import { FlowPage, type FlowBar } from "../flow/Flow";
import { workspaceStepProgress, workspaceStepTitle, type WorkspaceFlowShape, type WorkspaceStepKey } from "./create";
import { useCreateWorkspace, type CreateWorkspaceController } from "./useCreateWorkspace";
import { WorkspaceDoneStep } from "./steps/WorkspaceDoneStep";
import { WorkspaceImageStep } from "./steps/WorkspaceImageStep";
import { WorkspaceLayoutStep } from "./steps/WorkspaceLayoutStep";
import { WorkspaceNameStep } from "./steps/WorkspaceNameStep";
import { WorkspacePeopleStep } from "./steps/WorkspacePeopleStep";
import { WorkspaceStorageStep } from "./steps/WorkspaceStorageStep";

/**
 * `/workspace/new` — making a context that is not about one person.
 *
 * ## Why this is a screen and not a dialog in the console
 *
 * Three of its six steps are the same weight as onboarding's: a permanent name
 * claim, a credential for somebody's object storage, and a write into that
 * bucket. A modal over a file tree is the wrong frame for any of them — it says
 * "small, cancellable, you can go back", and the first step is none of those.
 * It is also a real URL, so an interrupted setup can be resumed by reloading
 * and a colleague can be pointed at it.
 *
 * ## There is no gate on this screen
 *
 * `/welcome` has one, because onboarding produces the one thing a person may
 * only have once and re-running it is a bug. This produces a thing they may
 * have several of, so the only limits are the control plane's own —
 * `MAX_WORKSPACES_PER_USER` and the create rate limit — and they arrive as
 * refusals from `createWorkspace` with an error the name step renders. A
 * client-side count would be a second copy of a rule that already exists, and
 * the copy would be the one that is wrong after a deploy.
 */
export function CreateWorkspaceScreen() {
  const router = useRouter();
  const bridge = Platform.OS === "web" ? getDesktopBridge() : null;
  const openLocal = bridge?.shell?.app === "context-desktop" && bridge.shell.platform === "macos" ? bridge.openLocalWorkspaces : undefined;
  const [cloud, setCloud] = useState(false);
  const capable = typeof openLocal === "function";
  const controller = useCreateWorkspace(capable && !cloud);
  const leave = () => backOrConsole(router);
  const choosing = capable && controller.step === "name" && controller.created === null && !controller.creating;
  if (choosing && !cloud) {
    return (
      <WorkspaceLocation
        onLeave={leave}
        openLocal={openLocal}
        onCloud={() => setCloud(true)}
        deviceSharing={bridge?.deviceSharing === true}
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
      back={choosing ? () => setCloud(false) : controller.back}
      onClose={controller.step === "done" ? undefined : slug === undefined ? leave : open}
    >
      <StepBody
        controller={controller}
        onOpenWorkspace={open}
        onOpenPeople={() => router.replace(slug === undefined ? "/console" : settingsHref(slug, "sharing"))}
      />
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
    <FlowPage title={workspaceStepTitle(step, displayName)} bar={bar}>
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
