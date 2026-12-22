import { FormError } from "../../design/components/Input";
import { FlowButton, FlowField, FlowFields, FlowFoot, FlowGroup } from "../../flow/Flow";
import { nameFeedback, rejectionFeedback, NAME_MAX_LENGTH } from "../../onboarding/name";
import { atShown, withoutAt } from "../../onboarding/steps/NameStep";
import { WORKSPACE_DISPLAY_NAME_MAX } from "../create";
import type { CreateWorkspaceController } from "../useCreateWorkspace";

/**
 * Step 1 — what the workspace is called, and what it is addressed by.
 *
 * ## Two fields, where onboarding has one
 *
 * Onboarding asks for a name and uses it as the display name too, because a
 * person's handle and a person's label are usually the same word. An
 * organisation's are not: "Acme Engineering" is what it is called and
 * `acme-eng` is what fits in `@acme-eng/1-projects/note.md`. Forcing one field
 * gets you either a handle nobody can read or a label nobody can type.
 *
 * The username follows the name until it is touched, and then it stops — see
 * `slugSuggestion`. A field that keeps overwriting what somebody typed is how a
 * permanent name gets claimed that nobody chose. Permanent is why its hint says
 * so before the press.
 */
export function WorkspaceNameStep({ controller }: { controller: CreateWorkspaceController }) {
  const { displayName, slug, nameStatus: status, creating, createFailure } = controller;
  const rejection = createFailure?.nameRejection;
  const feedback =
    rejection === undefined
      ? nameFeedback(status)
      : rejectionFeedback(rejection, status.kind === "empty" ? slug : status.normalized);

  return (
    <>
      <FlowGroup>
        <FlowFields>
          <FlowField
            label="Name"
            value={displayName}
            onChangeText={controller.setDisplayName}
            placeholder="Acme Engineering"
            maxLength={WORKSPACE_DISPLAY_NAME_MAX}
            editable={!creating}
            testID="workspace-display-name"
          />
          <FlowField
            label="Username"
            value={atShown(slug)}
            onChangeText={(typed) => controller.setSlug(withoutAt(typed))}
            placeholder="@acme-eng"
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={NAME_MAX_LENGTH + 1}
            editable={!creating}
            onSubmitEditing={() => {
              if (controller.canCreate) void controller.create();
            }}
            hint={feedback?.tone === "neutral" ? feedback.message : "Lowercase, numbers, hyphens. Can't change later"}
            error={feedback?.tone === "crit" ? feedback.message : undefined}
            free={rejection === undefined && status.kind === "available"}
            testID="workspace-slug"
          />
        </FlowFields>
      </FlowGroup>

      {createFailure !== null && rejection === undefined ? <FormError headline={createFailure.headline} next={createFailure.next} /> : null}

      <FlowFoot>
        <FlowButton
          kind="primary"
          label={creating ? "Creating…" : "Continue"}
          accessibilityLabel={status.kind === "available" ? `Create @${status.normalized}` : "Continue"}
          disabled={!controller.canCreate}
          onPress={() => void controller.create()}
          testID="workspace-name-submit"
        />
      </FlowFoot>
    </>
  );
}
