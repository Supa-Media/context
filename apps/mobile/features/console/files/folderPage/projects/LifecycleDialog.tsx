/**
 * "Edit lifecycle…": a folder's project steps (doc projects/project-lifecycle/about.md in @supa), drawn the
 * way "Edit statuses…" draws a folder's statuses (`StatusesDialog.tsx`): one row per step in order, a `⋯`
 * menu to move or delete it, and the step that is open shown as its fields. It reads and writes the
 * folder's `lifecycle.csv`, the same file agents edit; the foot names it and says who inherits it.
 *
 * Mock only: the fields are drawn, not yet saved (scope pending with Steve Jobs).
 */

import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Dialog, DialogActions } from "../../../../design/components/Dialog";
import { Icon } from "../../../../design/components/Icon";
import { TextField } from "../../../../design/components/Input";
import { Pill } from "../../../../design/components/Pill";
import { Text } from "../../../../design/components/Text";
import { radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import type { LifecycleStep } from "./lifecycle";

export function LifecycleDialog({
  steps,
  savesTo,
  inherited,
  onClose,
  initialOpen = null,
}: {
  steps: readonly LifecycleStep[];
  /** The lifecycle.csv this list is read from. */
  savesTo: string;
  /** The folder the list belongs to when it is not this one. */
  inherited: string | null;
  onClose: () => void;
  /** A step drawn open at once (a fixture's). */
  initialOpen?: string | null;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const [open, setOpen] = useState<string | null>(initialOpen);
  return (
    <Dialog title="Lifecycle" onClose={onClose} closable width={560} testID="lifecycle-dialog">
      <Text variant="treeMeta" style={styles.lede}>
        Every new project here starts with these steps. Blocking steps go one at a time; verification steps next to each other run side by side.
      </Text>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.list}>
        {steps.map((step, at) => (
          <View key={step.id} style={[styles.step, open === step.id && styles.stepOpen]} testID="lifecycle-row">
            <Pressable onPress={() => setOpen(open === step.id ? null : step.id)} role="button" aria-expanded={open === step.id} style={styles.head}>
              <Text variant="treeMeta" style={styles.number}>
                {at + 1}
              </Text>
              <View style={styles.title}>
                <Text variant="rowTitle" numberOfLines={1}>
                  {step.step}
                </Text>
                <Text variant="treeMeta" numberOfLines={1} style={styles.sub}>
                  {summary(step)}
                </Text>
              </View>
              <Pill flat tone={step.type === "verification" ? "accent" : "neutral"} style={styles.type} testID="lifecycle-type">
                {step.type}
              </Pill>
              <View style={styles.menu}>
                <Icon name="more" size={16} color={colors.muted} />
              </View>
            </Pressable>
            {open === step.id ? <StepFields step={step} /> : null}
          </View>
        ))}
      </ScrollView>
      <DialogActions>
        <Button label="Add a step" variant="dialog" onPress={() => {}} testID="lifecycle-add" />
        <Button label="Done" variant="dialogPrimary" onPress={onClose} testID="lifecycle-done" />
      </DialogActions>
      <Text variant="treeMeta" style={styles.foot} testID="lifecycle-saves-to">
        {inherited === null
          ? `Saves to ${savesTo}. Agents can edit it too. Subfolders use these steps unless they have their own.`
          : `These steps belong to ${inherited} and save to ${savesTo}, so changes apply there too.`}
      </Text>
    </Dialog>
  );
}

/** The row's second line: who owns it and who approves it. */
function summary(step: LifecycleStep): string {
  const parts = [step.owner === "" ? "No owner" : step.owner];
  if (step.approvers.length > 0) parts.push(`approved by ${step.approvers.join(", ")}`);
  if (step.prompt !== "") parts.push("has a prompt");
  return parts.join(" · ");
}

function StepFields({ step }: { step: LifecycleStep }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.fields} testID="lifecycle-fields">
      <View style={styles.pair}>
        <TextField label="Owner" size="sm" containerStyle={styles.half} defaultValue={step.owner} testID="lifecycle-owner" />
        <TextField label="Approvers" size="sm" containerStyle={styles.half} defaultValue={step.approvers.join("; ")} hint="Separate with ;" testID="lifecycle-approvers" />
      </View>
      <TextField label="Template" size="sm" defaultValue={step.template} placeholder="A note to start from" testID="lifecycle-template" />
      <TextField label="Done when" size="sm" defaultValue={step.doneWhen} testID="lifecycle-done-when" />
      <TextField label="Prompt for agents" size="sm" multiline numberOfLines={3} defaultValue={step.prompt} testID="lifecycle-prompt" />
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    lede: { color: colors.muted },
    scroll: { flexGrow: 0, maxHeight: 520 },
    list: { gap: 0 },
    step: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    stepOpen: { backgroundColor: colors.surface2, borderRadius: radii.sm },
    head: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 44, paddingHorizontal: space.x2 },
    number: { width: 16, textAlign: "right", color: colors.muted, fontVariant: ["tabular-nums"] },
    title: { flex: 1, minWidth: 0 },
    sub: { color: colors.muted },
    fields: { gap: space.x2, paddingHorizontal: space.x2, paddingBottom: space.x3, paddingLeft: space.x2 + 16 + space.x2 },
    pair: { flexDirection: "row", gap: space.x2 },
    half: { flex: 1 },
    type: { alignSelf: "center" },
    menu: { width: 20, height: 20, alignItems: "center", justifyContent: "center" },
    foot: { color: colors.muted },
  });
