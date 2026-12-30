import { errorWords } from "../../files/browser/errorWords";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { PressRow } from "../../../design/components/Button";
import { Icon } from "../../../design/components/Icon";
import { FormError } from "../../../design/components/Input";
import { Text } from "../../../design/components/Text";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { radii } from "../../../design/tokens";
import { RowButton, RowDetail, RowNote, SettingsRow } from "../rows/SettingsRow";
import { useArming } from "../../useArming";
import {
  danglingNote,
  groupRuleToken,
  groupSummary,
  memberLabel,
  type ConsoleGroup,
  type ConsoleGroupMember,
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
  const styles = useThemedStyles(makeStyles);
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
              confirm={armed}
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
        <RowDetail>
          {group.members.length === 0 ? null : (
            <View style={styles.chips}>
              {group.members.map((member) => (
                <MemberChip
                  key={member.userId}
                  member={member}
                  onRemove={actions === undefined ? undefined : () => run(() => actions.removeMember(group.groupId, member.userId))}
                />
              ))}
            </View>
          )}
          {note === null ? null : <RowNote>{note}</RowNote>}
        </RowDetail>
      ) : null}
      {failure === null ? null : <FormError headline={failure} />}
    </>
  );
}

function MemberChip({
  member,
  onRemove,
}: {
  member: ConsoleGroupMember;
  onRemove?: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={[styles.chip, member.live ? null : styles.chipDead]}>
      <Text
        variant="meta"
        style={member.live ? styles.chipText : styles.chipDeadText}
        accessibilityLabel={
          member.live
            ? memberLabel(member)
            : `${memberLabel(member)}, no longer a member of this workspace`
        }
      >
        {memberLabel(member)}
      </Text>
      {onRemove === undefined ? null : (
        <PressRow
          accessibilityLabel={`Remove ${memberLabel(member)} from this group`}
          onPress={onRemove}
          radius={radii.xs}
          style={styles.chipRemove}
          testID={`group-drop-${member.userId}`}
        >
          <Icon name="close" size={12} />
        </PressRow>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) => StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  // The chip's close control: a real target around a small mark, not a bare
  // "×" label that read as part of the name.
  chipRemove: { width: 22, height: 22, alignItems: "center", justifyContent: "center" },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radii.sm,
    borderWidth: 1,
    backgroundColor: colors.sharedWash,
    borderColor: colors.sharedText,
  },
  chipText: { color: colors.sharedText },
  /* Dashed and muted: it is a name that reaches nobody, not a fault. */
  chipDead: {
    backgroundColor: "transparent",
    borderStyle: "dashed",
    borderColor: colors.lineStrong,
  },
  chipDeadText: { color: colors.muted, textDecorationLine: "line-through" },
});
