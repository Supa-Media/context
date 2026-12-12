import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { FlowPage } from "../design/components/FlowPage";
import { Text } from "../design/components/Text";
import { leading, space } from "../design/tokens";
import { useThemedStyles, type Colors } from "../design/theme";
import { browseHref } from "../console/nav";
import {
  WORKSPACE_STEP_LABELS,
  workspaceStepTitle,
  workspaceStepsFor,
  type WorkspaceFlowShape,
  type WorkspaceStepKey,
} from "./create";
import { useCreateWorkspace, type CreateWorkspaceController } from "./useCreateWorkspace";
import { WorkspaceNameStep } from "./steps/WorkspaceNameStep";
import { WorkspaceStorageStep } from "./steps/WorkspaceStorageStep";
import { WorkspaceLayoutStep } from "./steps/WorkspaceLayoutStep";
import { WorkspaceImageStep } from "./steps/WorkspaceImageStep";
import { WorkspacePeopleStep } from "./steps/WorkspacePeopleStep";
import { WorkspaceDoneStep } from "./steps/WorkspaceDoneStep";
import { backOrConsole } from "../app/backOr";

/**
 * `/workspace/new` — making a context that is not about one person.
 *
 * ## Why this is a screen and not a dialog in the console
 *
 * Three of its five steps are the same weight as onboarding's: a permanent name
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
  const controller = useCreateWorkspace();

  return (
    <CreateWorkspaceChrome step={controller.step} shape={controller.shape}>
      <StepBody
        controller={controller}
        onOpenWorkspace={() => {
          const slug = controller.created?.slug;
          router.replace(slug === undefined ? "/console" : browseHref(slug));
        }}
        onCancel={() => backOrConsole(router)}
      />
    </CreateWorkspaceChrome>
  );
}

/**
 * The page around a step: the shared narrow `FlowPage`, with the step's own
 * body inside it. The first step is "New workspace"; later steps keep their own
 * titles. Separated from the screen for `WelcomeChrome`'s reason: it can be
 * rendered, and looked at, without a session or a deployment.
 */
export function CreateWorkspaceChrome({
  step,
  shape,
  children,
}: {
  step: WorkspaceStepKey;
  shape: WorkspaceFlowShape;
  children: ReactNode;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <FlowPage
      title={step === "name" ? "New workspace" : workspaceStepTitle(step)}
      width="narrow"
      foot={
        <Text variant="foot" style={styles.foot}>
          A workspace is a context several people share. Its notes live in a bucket you own,
          and `team` here means its members — never the internet.
        </Text>
      }
    >
      <StepRail step={step} shape={shape} />
      {children}
    </FlowPage>
  );
}

function StepBody({
  controller,
  onOpenWorkspace,
  onCancel,
}: {
  controller: CreateWorkspaceController;
  onOpenWorkspace: () => void;
  onCancel: () => void;
}) {
  switch (controller.step) {
    case "name":
      return <WorkspaceNameStep controller={controller} onCancel={onCancel} />;
    case "storage":
      return <WorkspaceStorageStep controller={controller} />;
    case "layout":
      return <WorkspaceLayoutStep controller={controller} />;
    case "image":
      return <WorkspaceImageStep controller={controller} />;
    case "people":
      return <WorkspacePeopleStep controller={controller} />;
    case "done":
      return <WorkspaceDoneStep controller={controller} onOpenWorkspace={onOpenWorkspace} />;
  }
}

/** The steps, as a row of plain words: the current one in text, the rest muted. */
function StepRail({ step, shape }: { step: WorkspaceStepKey; shape: WorkspaceFlowShape }) {
  const styles = useThemedStyles(makeStyles);
  const steps = workspaceStepsFor(shape);
  const current = steps.indexOf(step);

  return (
    <View style={styles.rail} accessibilityLabel={`Step ${current + 1} of ${steps.length}`}>
      {steps.map((key, index) => (
        <Text
          key={key}
          variant="foot"
          style={[styles.railLabel, index === current && styles.railLabelOn]}
        >
          {WORKSPACE_STEP_LABELS[key]}
        </Text>
      ))}
    </View>
  );
}

const makeStyles = (colors: Colors) => StyleSheet.create({
  rail: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: space.x4, marginBottom: space.x4 },
  railLabel: { color: colors.muted },
  railLabelOn: { color: colors.text, fontWeight: "600" },
  foot: { lineHeight: leading(12.5, 1.6), textAlign: "center" },
});
