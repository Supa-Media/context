import { Pressable, View } from "react-native";
import { Icon } from "../../../design/components/Icon";
import { Button } from "../../../design/components/Button";
import { TextField } from "../../../design/components/Input";
import { Text } from "../../../design/components/Text";
import { useColors, useThemedStyles } from "../../../design/theme";
import type { AccessMember } from "../access";
import { canMakeGroup, memberLabel, previewGroupName } from "../../groups/groups";
import { makeStyles } from "./styles";

/** The field takes the row's width; the box itself is the shared field's. */
const makerField = { flexGrow: 1, flexShrink: 1, minWidth: 0 };

/**
 * Making a group without leaving the note.
 *
 * A label and a set of people, and nothing else — no role, no description, no
 * nesting. A group here is a *name a folder rule can point at*; everything
 * else about it is decided in the Groups panel, which is where renaming one and
 * dropping somebody from every folder at once still live.
 *
 * The assembled name is shown as you type because **the prefix is not yours to
 * enter** — `buildGroupName` derives it from the workspace slug, so a field
 * that accepted `supa-leads` would produce `@supa-supa-leads`. Same reasoning,
 * and the same words, as `GroupsPanel`'s greyed prefix.
 */
export function GroupMaker({
  slug,
  members,
  state,
  problem,
  onChange,
  onCancel,
  onCreate,
}: {
  slug: string;
  members: readonly AccessMember[];
  state: { label: string; picked: string[] };
  /** What the server refused, or `null`. */
  problem: string | null;
  onChange: (next: { label: string; picked: string[] }) => void;
  onCancel: () => void;
  onCreate: () => void;
}) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const ready = canMakeGroup(state.label, state.picked);

  return (
    <View style={styles.maker} testID="share-group-maker">
      <View style={styles.makerRow}>
        <TextField
          size="md"
          label="Group name"
          labelHidden
          containerStyle={makerField}
          value={state.label}
          onChangeText={(label) => onChange({ ...state, label })}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="Group name"
          accessibilityLabel="Group name"
        />
        {/* Outline, not solid: the dialog's Done is its one primary button. */}
        <Button label="Create" kind="quiet" size="md" disabled={!ready} onPress={onCreate} />
        <Button label="Cancel" kind="quiet" size="md" onPress={onCancel} />
      </View>

      {problem === null ? null : (
        <Text variant="meta" style={styles.danger} testID="share-group-problem">
          {problem}
        </Text>
      )}

      <Text variant="meta" style={styles.meta}>
        {`Pick the people. It will be ${previewGroupName(slug, state.label)}`}
      </Text>

      {/*
        Every member, with the ones already picked marked. Not `addableMembers`
        — that excludes who is already in an existing group, and this group does
        not exist yet.
      */}
      <View style={styles.pickList}>
        {members.map((member) => {
          const on = state.picked.includes(member.userId);
          return (
            <Pressable
              key={member.userId}
              style={[styles.pick, on && styles.pickOn]}
              /*
                Web props, like `GeneralAccess` beside it. The RN-flavoured
                `accessibilityRole` / `accessibilityState` pair does not reach
                the DOM as `aria-checked` here, so a screen reader was told this
                was a checkbox and never told whether it was ticked.
              */
              role="checkbox"
              aria-checked={on}
              accessibilityLabel={memberLabel(member)}
              testID={`share-group-pick-${member.userId}`}
              onPress={() =>
                onChange({
                  ...state,
                  picked: on ? state.picked.filter((id) => id !== member.userId) : [...state.picked, member.userId],
                })
              }
            >
              {on ? <Icon name="check" size={16} /> : null}
              <Text variant="meta" style={on ? { color: colors.text } : styles.meta}>
                {memberLabel(member)}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
