import { errorWords } from "../../files/browser/errorWords";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { PressRow } from "../../../design/components/Button";
import { Icon } from "../../../design/components/Icon";
import { FormError, TextField } from "../../../design/components/Input";
import { Text } from "../../../design/components/Text";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { radii } from "../../../design/tokens";
import { RowButton, RowButtons, RowDetail, RowNote, SettingsRow } from "../rows/SettingsRow";
import { useArming } from "../../useArming";
import {
  addableMembers,
  canSubmitLabel,
  danglingNote,
  groupRuleToken,
  groupSummary,
  memberLabel,
  type ConsoleGroup,
  type ConsoleGroupMember,
  type GroupActions,
  type GroupsView,
} from "../../groups/groups";
import type { ConsoleMember } from "../../members/members";

/**
 * The named sets of people a folder rule can point at.
 *
 * **Nobody should have to come here first.** A group is what you get when you
 * have handed the same two people the same folder three times; this page is
 * where you rename one, or drop somebody from every folder at once. Sharing a
 * single note with a single person needs none of it — that is the share
 * dialog, and a group is the thing that stops it being six presses next time.
 *
 * ## What this page must say out loud
 *
 * **A name here grants nothing on its own.** The control plane intersects a
 * group's names with live workspace membership, so somebody who has left
 * reaches nothing — `live: false` on the row. That is the intersection
 * working, not a fault, and the copy says so: hiding the name would leave an
 * owner believing the group is smaller than their `privacy.md` says, and
 * alarming about it would send them hunting for a breach that is not there.
 *
 * **The prefix is not yours to type.** `@supa-` is the workspace's own slug,
 * derived by `buildGroupName` from the workspace rather than accepted from the
 * form, because group names share one global namespace with every username and
 * workspace slug. The field shows the prefix, greyed, and takes the label —
 * which is the interface telling the truth about where the name comes from.
 *
 * Every control comes from `view.actions`, **absent** as a whole object for
 * anybody who is not an owner and in the demo: `listGroups` and every mutation
 * beside it are owner-only on the backend, for the reason the note census is.
 */
export function GroupsPanel({
  view,
  members,
  slug,
}: {
  view: GroupsView;
  /** This context's people, for the add control. */
  members: readonly ConsoleMember[];
  /** The workspace's own slug, shown as the fixed half of a new name. */
  slug: string;
}) {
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

  const names = view.groups.map((group) => group.label).join(", ");
  return (
    <>
      <SettingsRow
        icon="people"
        title="Groups"
        value={view.loading ? "Loading" : view.groups.length === 0 ? "None yet" : names}
        control={
          view.groups.length === 0 && actions === undefined ? null : (
            <RowButton
              label={open ? "Close" : actions === undefined ? "View" : "Manage"}
              expanded={open}
              accessibilityLabel={open ? "Close groups" : "Groups"}
              onPress={() => setOpen(!open)}
              testID="sharing-groups-toggle"
            />
          )
        }
      />
      {open ? (
        <>
          {view.groups.map((group) => (
            <GroupRow key={group.groupId} group={group} members={members} actions={actions} />
          ))}
          {actions === undefined ? null : <NewGroup slug={slug} actions={actions} />}
        </>
      ) : null}
    </>
  );
}

function GroupRow({
  group,
  members,
  actions,
}: {
  group: ConsoleGroup;
  members: readonly ConsoleMember[];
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
  const addable = addableMembers(group, members);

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
          {actions === undefined || addable.length === 0 ? null : (
            <RowButtons>
              {addable.map((member) => (
                <RowButton
                  key={member.userId}
                  label={`Add ${member.name ?? member.email ?? member.userId}`}
                  accessibilityLabel={`Add ${member.name ?? member.email ?? member.userId} to this group`}
                  disabled={busy}
                  onPress={() => run(() => actions.addMember(group.groupId, member.userId))}
                  testID={`group-add-${member.userId}`}
                />
              ))}
            </RowButtons>
          )}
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
  const colors = useColors();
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
          <Icon name="close" size={12} color={colors.text2} />
        </PressRow>
      )}
    </View>
  );
}

/**
 * The prefix is shown and cannot be edited.
 *
 * `@supa-` is this workspace's own slug, and `buildGroupName` derives it
 * server-side rather than trusting the form. Showing it greyed beside the
 * field is the honest version of that: it tells somebody where the name comes
 * from before they wonder why they cannot type it, and it is what stops the
 * question "can I call this @leads?" being answered by a refusal.
 */
function NewGroup({ slug, actions }: { slug: string; actions: GroupActions }) {
  const [label, setLabel] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setFailure(null);
    try {
      await actions.create(label);
      setLabel("");
    } catch (error) {
      setFailure(errorWords(error, "That didn’t work. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <RowDetail>
      <TextField
        label={`New group, @${slug}-`}
        value={label}
        onChangeText={setLabel}
        placeholder="leads"
        autoCapitalize="none"
        autoCorrect={false}
        testID="group-new-label"
      />
      <RowButtons>
        <RowButton label="Create" accessibilityLabel="Create this group" disabled={busy || !canSubmitLabel(label)} onPress={submit} testID="group-create" />
      </RowButtons>
      {failure === null ? null : <FormError headline={failure} />}
    </RowDetail>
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
