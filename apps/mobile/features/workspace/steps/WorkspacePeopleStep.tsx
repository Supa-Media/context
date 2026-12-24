import { ROW_FACE } from "../../design/components/ListRow";
import { View } from "react-native";
import { PersonFace } from "../../console/faces/PersonFace";
import { atName } from "../../console/format";
import { describeMembersFailure, type AssignableRole } from "../../console/members/members";
import { SettingsIcon } from "../../console/settings/rows/SettingsIcon";
import { RowButton, SettingsRow } from "../../console/settings/rows/SettingsRow";
import { FormError } from "../../design/components/Input";
import { SwipeChoice } from "../../design/components/sketch/SwipeChoice";
import { FlowButton, FlowField, FlowFoot, FlowGroup, FlowNote } from "../../flow/Flow";
import { describeInviteDraftRejection, peopleCaveat } from "../create";
import type { CreateWorkspaceController } from "../useCreateWorkspace";

const CAN: ReadonlyArray<{ role: AssignableRole; pick: string; can: string }> = [
  { role: "member", pick: "View", can: "Can view" },
  { role: "editor", pick: "Edit", can: "Can edit" },
];

/**
 * Step 5 — the people. The step that makes this a workspace rather than a
 * second personal workspace.
 *
 * ## Why the invitations are queued rather than sent one at a time
 *
 * `inviteMember` is rate limited per account, and a box that fires on every
 * press is the shape most likely to meet that limit and least likely to say
 * which of five people it got to. A list you can edit before committing is also
 * simply the right shape for "invite the team": it is four colleagues and a
 * typo, and the typo is easier to fix before it is a live invitation than
 * after.
 *
 * ## What this screen must never do
 *
 * **Say whether the person exists.** Nothing here may and nothing here can: an
 * invitation is addressed to a *string*, resolved to an account only when
 * somebody accepts, precisely so that inviting `@lk` and inviting
 * `@does-not-exist` are indistinguishable. Anybody with an account has an
 * invite box, and a box that answered would be a name-enumeration endpoint. So
 * the only refusals below are about the *shape* of what was typed, which is a
 * fact about the string and could not have been about who exists.
 *
 * **Imply anybody has access yet.** An invitation is an offer. Until it is
 * answered the workspace has one member, and the list is headed "Invited when you continue"
 * and no row says anybody has joined.
 */
export function WorkspacePeopleStep({ controller }: { controller: CreateWorkspaceController }) {
  const { queued, sending, sendResult, draftRejection } = controller;
  const caveat = peopleCaveat(controller.shape);

  return (
    <>
      {queued.length > 0 ? (
        <FlowGroup title="Invited when you continue" testID="workspace-invite-list">
          {queued.map((invite, index) => {
            const email = invite.invitee.replace(/^@/, "").includes("@");
            return (
              <SettingsRow
                key={`${invite.invitee}-${index}`}
                picture={email ? <SettingsIcon name="mail" /> : <PersonFace name={atName(invite.invitee)} size={ROW_FACE} />}
                title={email ? invite.invitee : atName(invite.invitee)}
                value={CAN.find((entry) => entry.role === invite.role)?.can}
                control={
                  <RowButton
                    label="Remove"
                    accessibilityLabel={`Remove ${invite.invitee} from the list`}
                    disabled={sending}
                    onPress={() => controller.dropInvite(index)}
                    testID={`workspace-invite-remove-${index}`}
                  />
                }
              />
            );
          })}
        </FlowGroup>
      ) : null}

      <FlowGroup title={queued.length > 0 ? "Someone else" : undefined}>
        <FlowField
          label="Username or email"
          value={controller.inviteDraft}
          onChangeText={controller.setInviteDraft}
          placeholder="@name or name@example.com"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          editable={!sending}
          onSubmitEditing={controller.addInvite}
          error={draftRejection ? describeInviteDraftRejection(draftRejection) : undefined}
          testID="workspace-invite-draft"
        />
        <SettingsRow
          icon="pencil"
          title="They can"
          control={
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <View role="radiogroup" aria-label="They can" style={{ flexDirection: "row", gap: 6 }}>
                {CAN.map(({ role, pick }) => (
                  <SwipeChoice
                    key={role}
                    radio
                    label={pick}
                    on={controller.draftRole === role}
                    disabled={sending}
                    onPress={() => controller.setDraftRole(role)}
                    testID={`workspace-invite-role-${role}`}
                  />
                ))}
              </View>
              <RowButton label="Add" accessibilityLabel="Add to the list" disabled={sending} onPress={controller.addInvite} testID="workspace-invite-add" />
            </View>
          }
        />
      </FlowGroup>

      {/*
        A partial send. The successes are already real invitations — re-sending
        one supersedes a live row — so they are reported and dropped from the
        queue, and only what failed is still in the list above.
      */}
      {sendResult !== null && sendResult.failed.length > 0 ? (
        <FormError
          headline={sendResult.sent.length > 0 ? `${sendResult.sent.length} sent; ${sendResult.failed.length} did not.` : "None of those could be sent."}
          next={describeMembersFailure(sendResult.failed[0]!.error).headline}
        />
      ) : null}

      {caveat ? <FlowNote tone="warn">{caveat}</FlowNote> : null}

      <FlowFoot>
        {queued.length > 0 ? (
          <FlowButton label="Skip" accessibilityLabel="Skip without inviting anyone" disabled={sending} onPress={controller.skipInvites} testID="workspace-invite-skip" />
        ) : null}
        <FlowButton
          kind="primary"
          label={sending ? "Sending…" : "Continue"}
          accessibilityLabel={queued.length === 0 ? "Continue" : `Send ${queued.length} ${queued.length === 1 ? "invitation" : "invitations"} and continue`}
          disabled={sending}
          onPress={() => void controller.sendInvites()}
          testID="workspace-invite-send"
        />
      </FlowFoot>
    </>
  );
}
