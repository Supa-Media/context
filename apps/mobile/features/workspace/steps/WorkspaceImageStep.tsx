import { ROW_FACE } from "../../design/components/ListRow";
import { useState } from "react";
import { WorkspaceEmojiGrid, useWorkspaceIconSave } from "../../console/settings/panels/WorkspaceIconPicker";
import { RowButton, RowProblem, SettingsRow } from "../../console/settings/rows/SettingsRow";
import { WorkspaceMark } from "../../console/WorkspaceMark";
import { FlowButton, FlowFoot, FlowGroup } from "../../flow/Flow";
import { imageStepOffersPhoto } from "../create";
import type { CreateWorkspaceController } from "../useCreateWorkspace";

/**
 * Step 4 — the picture the workspace is drawn with.
 *
 * ## Why it is a step and not only a setting
 *
 * The mark was chosen in settings and nowhere else, so every new workspace
 * arrived drawn as the first letter of its slug — and a person holding `@acme`
 * and `@atlas` got **A** twice in the switcher whose whole job is telling them
 * apart. The owner asked for it here (2026-09-26), and it is also the image a
 * published website shows as its favicon, so it is worth choosing once, early.
 *
 * ## The same picker as settings, not a second one
 *
 * The grid and the saving are `WorkspaceIconPicker`'s own, through the same
 * owner-only mutations and the same size and shape checks. Here an emoji is
 * picked first and saved by Continue; a photo saves as it is chosen, and moves
 * on. A photo is offered only where there is a bucket to hold it — see
 * `imageStepOffersPhoto` — and the row says why where it is not.
 */
export function WorkspaceImageStep({ controller }: { controller: CreateWorkspaceController }) {
  const [emoji, setEmoji] = useState<string | null>(null);
  const icon = useWorkspaceIconSave(controller.created?.workspaceId ?? null, controller.continuePastImage);
  const photo = imageStepOffersPhoto(controller.shape);

  return (
    <>
      <FlowGroup testID="workspace-image-step">
        <SettingsRow
          picture={<WorkspaceMark label={controller.created?.slug ?? ""} size={ROW_FACE} />}
          title="A photo"
          value={photo ? null : "Once it has somewhere to keep notes"}
          control={photo ? <RowButton label="Upload" accessibilityLabel="Upload a photo" disabled={icon.busy} onPress={icon.pickPhoto} testID="workspace-icon-photo" /> : null}
        />
        {icon.error === null ? null : <RowProblem testID="workspace-icon-error">{icon.error}</RowProblem>}
      </FlowGroup>

      <FlowGroup title="Or an emoji">
        <WorkspaceEmojiGrid chosen={emoji} disabled={icon.busy} onChoose={setEmoji} />
      </FlowGroup>

      <FlowFoot>
        <FlowButton label="Skip" accessibilityLabel="Skip the picture" disabled={icon.busy} onPress={controller.continuePastImage} testID="workspace-image-skip" />
        <FlowButton
          kind="primary"
          label={icon.busy ? "Saving…" : "Continue"}
          disabled={icon.busy || emoji === null}
          onPress={() => {
            if (emoji !== null) icon.setEmoji(emoji);
          }}
          testID="workspace-image-continue"
        />
      </FlowFoot>
    </>
  );
}
