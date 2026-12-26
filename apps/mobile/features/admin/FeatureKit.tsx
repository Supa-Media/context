/**
 * The Features tab's small parts, sized like settings rather than like a form (the owner, 2026-11-11, on the first
 * draft: oversized buttons, a full-width field always open, an empty box a third of the screen tall). A section is a
 * heading over hairline rows, never a tinted box; a choice is the shared view switch (the words, the one that is on
 * underlined in pencil, no fill); people are plain names in a line, each with a quiet Remove link; a field opens only on "Add"
 * (UI guide 3-components: view switch, text link; no pills, no chips with an ×, never #8A9BF2 as a fill).
 */

import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View, type ViewStyle } from "react-native";
import { Button, TextField, leading, radii, space, useThemedStyles, Text, type Colors } from "../design";
import { FieldButton } from "../design/components/FieldButton";
import { pointerType } from "../design/tokens";
import { TextLink } from "../design/components/TextLink";
import { ViewSwitch } from "../design/components/ViewSwitch";
import { messageFor } from "./SecretDialogs";

/** One change at a time, with the server's refusal in words. */
export function useAct() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  async function act(run: () => Promise<unknown>, fallback: string): Promise<boolean> {
    setBusy(true);
    setProblem(null);
    try {
      await run();
      return true;
    } catch (error: unknown) {
      setProblem(messageFor(error, fallback));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, problem, act };
}

export type Act = ReturnType<typeof useAct>["act"];

/** A section: its heading, and on the right a quiet sentence or an action. */
export function Section({ title, aside, children, testID }: { title: string; aside?: ReactNode; children: ReactNode; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.section} testID={testID}>
      <View style={styles.sectionHead}>
        <Text variant="rowTitle" role="heading" aria-level={2} style={styles.sectionTitle}>
          {title}
        </Text>
        {typeof aside === "string" ? <Text variant="meta">{aside}</Text> : aside}
      </View>
      <View style={styles.rows}>{children}</View>
    </View>
  );
}

/** A row under a section heading: a hairline above it, nothing around it. */
export function Row({ children, testID }: { children: ReactNode; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.row} testID={testID}>
      {children}
    </View>
  );
}

/** A blue word that does something, such as "New group". */
export function LinkButton({ label, onPress, disabled = false, style, testID }: { label: string; onPress: () => void; disabled?: boolean; style?: ViewStyle; testID?: string }) {
  return <Button label={label} kind="quiet" size="sm" disabled={disabled} onPress={onPress} style={style} testID={testID} />;
}

/** Off, Testers, Everyone: the shared view switch, the one that is on behind the highlighter (UI guide 3-components). */
export function ModeSwitch<T extends string>({
  label,
  options,
  value,
  unset = false,
  onChange,
  disabled,
  testID,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  /** The word shown is only a default nobody has saved, so pressing it still sends it. */
  unset?: boolean;
  onChange: (value: T) => void;
  disabled: boolean;
  testID: string;
}) {
  return (
    <ViewSwitch
      role="radiogroup"
      label={label}
      options={options}
      value={value}
      disabled={disabled}
      onChange={(next) => (next === value && !unset ? undefined : onChange(next))}
      testID={testID}
    />
  );
}

export type ChipSpec = { key: string; name: string; count?: number; onRemove: () => Promise<unknown> };

/** One name on its own line, a group with its head count ("Dogfood · 4 people"), and a quiet Remove link after it. */
function Chip({ chip, act, busy, testID }: { chip: ChipSpec; act: Act; busy: boolean; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.item}>
      <Text variant="meta" style={styles.chipText} numberOfLines={1}>
        {chip.name}
        {chip.count === undefined ? null : <Text variant="meta">{` · ${chip.count} ${chip.count === 1 ? "person" : "people"}`}</Text>}
      </Text>
      <TextLink
        label="Remove"
        tone="quiet"
        style={styles.remove}
        accessibilityLabel={`Remove ${chip.name}`}
        disabled={busy}
        onPress={() => void act(chip.onRemove, "That was not removed. Try again.")}
        testID={`${testID}-remove-${chip.name}`}
      />
    </View>
  );
}

export type Suggestion = { key: string; name: string; note: string; onPick: () => Promise<unknown> };

/**
 * A line of chips ending in "Add", which turns into a small field in place. Typing narrows `suggestions` (groups),
 * a tap on one adds it; Enter adds what was typed, as the matching suggestion when the words are its name.
 */
export function ChipLine({
  label,
  chips,
  suggestions = [],
  addLabel,
  placeholder,
  onAdd,
  act,
  busy,
  testID,
}: {
  label?: string;
  chips: ChipSpec[];
  suggestions?: Suggestion[];
  addLabel: string;
  placeholder: string;
  onAdd: (typed: string) => Promise<boolean>;
  act: Act;
  busy: boolean;
  testID: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const words = typed.trim().toLowerCase();
  const shown = suggestions.filter((s) => words === "" || s.name.toLowerCase().includes(words));
  const close = () => {
    setOpen(false);
    setTyped("");
  };
  async function submit() {
    if (words === "") return;
    const exact = suggestions.find((s) => s.name.toLowerCase() === words);
    const done = exact ? await act(exact.onPick, "That group was not added. Try again.") : await onAdd(typed.trim());
    if (done) close();
  }
  return (
    <View style={styles.chipLine} testID={testID}>
      {label === undefined ? null : (
        <Text variant="meta" style={styles.lineLabel}>
          {label}
        </Text>
      )}
      {chips.map((c) => (
        <Chip key={c.key} chip={c} act={act} busy={busy} testID={testID} />
      ))}
      {open ? (
        <View style={styles.addWrap}>
          <View style={styles.addRow}>
            <TextField
              label={addLabel}
              labelHidden
              size="sm"
              autoFocus
              value={typed}
              onChangeText={setTyped}
              onSubmitEditing={() => void submit()}
              onKeyPress={(e) => (e.nativeEvent.key === "Escape" ? close() : undefined)}
              placeholder={placeholder}
              autoCapitalize="none"
              autoCorrect={false}
              editable={!busy}
              containerStyle={styles.field}
              testID={`${testID}-field`}
            />
            <View style={styles.addButtons}>
              <FieldButton label="Add" kind="quiet" size="sm" disabled={busy || words === ""} onPress={() => void submit()} testID={`${testID}-button`} />
              <FieldButton label="Cancel" kind="quiet" size="sm" onPress={close} testID={`${testID}-cancel`} />
            </View>
          </View>
          {shown.length === 0 ? null : (
            <View style={styles.suggestions}>
              {shown.map((s) => (
                <Pressable
                  key={s.key}
                  role="button"
                  accessibilityLabel={`Add ${s.name}`}
                  disabled={busy}
                  onPress={() => void act(s.onPick, "That group was not added. Try again.").then((done) => (done ? close() : undefined))}
                  testID={`${testID}-pick-${s.name}`}
                  style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.suggestion, hovered && styles.suggestionHover]}
                >
                  <Text variant="meta" style={styles.chipText}>
                    {s.name}
                  </Text>
                  <Text variant="meta">{s.note}</Text>
                </Pressable>
              ))}
            </View>
          )}
        </View>
      ) : (
        <View style={styles.item}>
          <TextLink label="Add" accessibilityLabel={addLabel} disabled={busy} onPress={() => setOpen(true)} testID={`${testID}-open`} />
        </View>
      )}
    </View>
  );
}

const CHIP = 28;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    section: { marginBottom: space.x5 * 2, minWidth: 0 },
    sectionHead: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", columnGap: space.x4, rowGap: 2, paddingBottom: space.x2 },
    sectionTitle: { fontSize: pointerType.lede, lineHeight: leading(pointerType.lede, 1.4), fontWeight: "700" },
    rows: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    row: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingVertical: space.x4, gap: space.x3, minWidth: 0 },
    chipLine: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.x5, minWidth: 0 },
    lineLabel: { color: colors.muted },
    item: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: CHIP, maxWidth: "100%" },
    // The name's own size and weight, so the list reads as names.
    remove: { fontSize: pointerType.meta, lineHeight: leading(pointerType.meta, 1.5), fontWeight: "400" },
    chipText: { color: colors.text, flexShrink: 1 },
    addWrap: { position: "relative", zIndex: 5, flexShrink: 1, minWidth: 0 },
    // On a phone the buttons go under the field, which then has room for its whole hint.
    addRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.x1, minHeight: CHIP },
    addButtons: { flexDirection: "row", gap: space.x1 },
    field: { width: 220, maxWidth: "100%", minWidth: 0, flexGrow: 1, flexShrink: 1 },
    suggestions: {
      marginTop: 4,
      width: 220,
      maxWidth: "100%",
      padding: 4,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radii.card,
      backgroundColor: colors.ground,
      gap: 2,
    },
    suggestion: { flexDirection: "row", justifyContent: "space-between", gap: space.x2, paddingHorizontal: 10, paddingVertical: 6, borderRadius: radii.sm },
    suggestionHover: { backgroundColor: colors.surface3 },
  });
