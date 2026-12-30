import { errorWords } from "../../files/browser/errorWords";
import { View } from "react-native";
import { useState } from "react";
import { FormError } from "../../../design/components/Input";
import { RowButton, RowDetail, RowNote, SettingsRow } from "../rows/SettingsRow";
import { useArming } from "../../useArming";
import {
  danglingNote,
  groupRuleToken,
  groupSummary,
  memberLabel,
  type ConsoleGroup,
  type GroupActions,
  type GroupsView,
} from "../../groups/groups";

/** Legacy groups remain visible so owners can review and revoke existing access. */
export function GroupsPanel({ view }: { view: GroupsView }) {
  const { actions } = view;
  const [open, setOpen] = useState(false);

  // A query that came back as an error is neither an empty list nor a
  // permanent "Loading…" — the same guard `SharedLinksPanel` makes.
  if (view.failure) {
    return (
      <View testID="groups-failure">
        <FormError
          headline={view.failure.headline}
          next={[view.failure.next, view.failure.detail].filter(Boolean).join(" ")}
        />
      </View>
    );
  }

  if (!view.groups.length) return null;
  const names = view.groups.map((group) => group.label).join(", ");
  return (
    <>
      <SettingsRow
        icon="people"
        title="Groups"
        value={names}
        control={
          <RowButton
            label={open ? "Close" : actions === undefined ? "View" : "Manage"}
            expanded={open}
            accessibilityLabel={open ? "Close groups" : "Groups"}
            onPress={() => setOpen(!open)}
            testID="sharing-groups-toggle"
          />
        }
      />
      {open ? (
        <>
          {view.groups.map((group) => (
            <GroupRow key={group.groupId} group={group} actions={actions} />
          ))}
        </>
      ) : null}
    </>
  );
}

function GroupRow({
  group,
  actions,
}: {
  group: ConsoleGroup;
  actions?: GroupActions;
}) {
  const [open, setOpen] = useState(false);
  const live = group.members.filter((member) => member.live).map(memberLabel);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /**
   * Two presses, and the second expires — the arming `MembersSection`'s Remove
   * and `SharedLinksPanel`'s Revoke both use. Deleting a group does not
   * rewrite anybody's manifest, but a folder rule naming it stops resolving to
   * people the moment it goes, which is exactly the kind of change a mis-tap
   * must not make.
   */
  const removal = useArming(() => run(() => actions!.remove(group.groupId)));
  const note = danglingNote(group);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setFailure(null);
    try {
      await action();
    } catch (error) {
      setFailure(errorWords(error, "That didn’t work. Try again."));
    } finally {
      setBusy(false);
    }
  }

  const armed = removal.stage === "armed";
  return (
    <>
      <SettingsRow
        nested
        title={group.label}
        value={[live.length === 0 ? "Nobody yet" : live.join(", "), groupRuleToken(group)].join(" · ")}
        disclosure={{ open, label: `${group.label}: ${groupSummary(group)}`, onToggle: () => setOpen((was) => !was), testID: `group-open-${group.groupId}` }}
        control={
          actions === undefined ? null : (
            <RowButton
              label={armed ? "Confirm" : "Delete"}
              tone="danger"
              disabled={busy}
              accessibilityLabel={armed ? `Confirm: delete the group ${group.label}` : `Delete the group ${group.label}`}
              onPress={removal.press}
              testID={`group-delete-${group.groupId}`}
            />
          )
        }
      />
      {open ? (
        <>
          {group.members.map((member) => (
            <SettingsRow
              key={member.userId}
              wrap
              nested
              title={memberLabel(member)}
              value={member.live ? undefined : "No longer a member of this workspace"}
              control={actions === undefined ? null : (
                <RowButton
                  label="Remove"
                  tone="danger"
                  disabled={busy}
                  accessibilityLabel={`Remove ${memberLabel(member)} from this group`}
                  onPress={() => run(() => actions.removeMember(group.groupId, member.userId))}
                  testID={`group-drop-${member.userId}`}
                />
              )}
            />
          ))}
          {note === null ? null : <RowDetail><RowNote>{note}</RowNote></RowDetail>}
        </>
      ) : null}
      {failure === null ? null : <FormError headline={failure} />}
    </>
  );
}
