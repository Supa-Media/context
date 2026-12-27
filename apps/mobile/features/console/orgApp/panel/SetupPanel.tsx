import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../../design/components/Button";
import { TextField } from "../../../design/components/Input";
import { Menu } from "../../../design/components/Menu";
import { Text } from "../../../design/components/Text";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { space } from "../../../design/tokens";
import { parse } from "../../files/data/metrics";
import { AreaPill } from "../AreaPill";
import { areaName, type OrgArea, type OrgMetric } from "../model";
import { useOrg } from "../orgUi";
import { metricOpens, PanelTitle } from "./panelParts";
import { metricNameProblem, setupDraft, setupEdit, targetProblem, type SetupDraft, type Way } from "./panelWords";
import { PickBox } from "./PickBox";

const EVERY: readonly (readonly [string, string])[] = [["day", "Every day"], ["week", "Every 7 days"], ["month", "Every month"]];
const WAYS: readonly (readonly [Way, string])[] = [["least", "At least"], ["most", "At most"]];
type Wrong = Partial<Record<"name" | "formula" | "bar", string>>;

/**
 * How a metric is worked out and what it should be, as one form over the metric. Save makes one change of whatever is
 * different. What its note says, everything but the target, can only be changed where there is a note.
 */
export function SetupPanel({ area, metric }: { area: OrgArea; metric: OrgMetric }) {
  const ui = useOrg();
  const styles = useThemedStyles(makeStyles);
  const [draft, setDraft] = useState<SetupDraft>(() => setupDraft(metric));
  const [wrong, setWrong] = useState<Wrong>({});
  const noted = metric.note !== null;
  const edit = setupEdit(metric, draft);
  const put = (to: Partial<SetupDraft>) => {
    setDraft((was) => ({ ...was, ...to }));
    // Words about a field go once it is typed in again; they are checked when it is left or saved.
    setWrong((was) => Object.fromEntries(Object.entries(was).filter(([key]) => !(key in to))));
  };
  const problems = (): Wrong => {
    const others = ui.metricNames.filter((name) => name !== metric.name);
    const name = noted && draft.name.trim() !== metric.name ? metricNameProblem(draft.name, others) : null;
    const read = noted && draft.formula.trim() !== metric.formula.trim() ? parse(draft.formula.trim()) : null;
    const bar = targetProblem(draft.bar);
    return { ...(name === null ? {} : { name }), ...(read === null || read.ok ? {} : { formula: read.message }), ...(bar === null ? {} : { bar }) };
  };
  const check = (key: keyof Wrong) => () => {
    const found = problems()[key];
    if (found !== undefined) setWrong((was) => ({ ...was, [key]: found }));
  };
  const leave = () => {
    if (ui.trail.length > 0) ui.back();
    else ui.openPanel(metricOpens(area, metric));
    // The button that opened the form is drawn again in its place: the keyboard goes to it once it is there.
    if (typeof document !== "undefined") setTimeout(() => document.querySelector?.<HTMLElement>('[data-testid="org-setup-open"]')?.focus(), 0);
  };
  // Escape leaves setup through the same path as Cancel, restoring the metric panel and its trigger.
  const onKeyPress = ({ nativeEvent }: { nativeEvent: { key: string } }) => (nativeEvent.key === "Escape" ? leave() : undefined);
  const save = () => {
    if (edit === null || !ui.canEdit) return;
    const found = problems();
    setWrong(found);
    if (Object.keys(found).length === 0 && ui.edit(edit, "Saved.")) leave();
  };
  // The strip as the chart will draw it, judged against the target being typed.
  const sample: OrgMetric = { ...metric, ...edit, name: draft.name.trim() || metric.name, short: draft.short };
  const every = EVERY.some(([key]) => key === metric.every) || metric.every === "" ? EVERY : [...EVERY, [metric.every, `Every ${metric.every}`] as const];
  const size = ui.compact ? "lg" : "md";
  const locked = !ui.canEdit;
  return (
    <>
      <PanelTitle>{metric.name}</PanelTitle>
      <View style={styles.form} testID="org-setup">
        {noted ? (
          <>
            <TextField label="Name" autoFocus={!ui.compact} size="md" value={draft.name} onChangeText={(name) => put({ name })} onBlur={check("name")} onSubmitEditing={save} onKeyPress={onKeyPress} editable={!locked} {...(wrong.name === undefined ? {} : { error: wrong.name })} testID="org-setup-name" />
            <TextField label="Short name on the chart" size="md" value={draft.short} placeholder={draft.name} maxLength={16} onChangeText={(short) => put({ short })} onSubmitEditing={save} onKeyPress={onKeyPress} editable={!locked} testID="org-setup-short" />
          </>
        ) : null}
        <View style={styles.sample} testID="org-setup-sample">
          <AreaPill name={areaName(ui.model, area, ui.workspace.name)} metric={sample} reading={ui.reading(sample)} numbers look={ui.pills} />
        </View>
        {noted ? (
          <>
            <TextField label="Worked out from" size="md" multiline numberOfLines={3} style={styles.formula} value={draft.formula} onChangeText={(formula) => put({ formula })} onBlur={check("formula")} autoCapitalize="none" autoCorrect={false} spellCheck={false} onKeyPress={onKeyPress} editable={!locked} {...(wrong.formula === undefined ? {} : { error: wrong.formula })} testID="org-setup-formula" />
            <Choice label="Read again" set={every} on={draft.every} onPick={(to) => put({ every: to })} testID="org-setup-every" />
          </>
        ) : (
          <Text variant="paneSub" style={styles.quiet} testID="org-setup-no-note">
            {ui.metricNames.includes(metric.name)
              ? "Its name and how it is worked out can be changed here once this is published."
              : "Only its target can be changed here. No metric note has this name, so there is nowhere to say how it is worked out."}
          </Text>
        )}
        <Choice label="Good is" set={WAYS} on={draft.way} onPick={(way) => put({ way })} testID="org-setup-way" />
        <TextField label="Target" autoFocus={!noted && !ui.compact} size="md" value={draft.bar} placeholder="No target" onChangeText={(bar) => put({ bar })} onBlur={check("bar")} onSubmitEditing={save} onKeyPress={onKeyPress} editable={!locked} {...(draft.by === "" ? {} : { hint: `Still${draft.by}` })} {...(wrong.bar === undefined ? {} : { error: wrong.bar })} testID="org-setup-target" />
        <View style={styles.acts}>
          <Button kind="primary" size={size} label="Save" disabled={edit === null || locked} onPress={save} testID="org-setup-save" />
          <Button kind="quiet" size={size} label="Cancel" onPress={leave} testID="org-setup-cancel" />
        </View>
      </View>
    </>
  );
}

function Choice<T extends string>({ label, set, on, onPick, testID }: { label: string; set: readonly (readonly [T, string])[]; on: T; onPick: (to: T) => void; testID: string }) {
  const { canEdit } = useOrg();
  return (
    <PickBox
      label={label}
      value={set.find(([key]) => key === on)?.[1] ?? "Every 7 days"}
      disabled={!canEdit}
      testID={testID}
      // Ids of its own: a menu draws the sign it knows for "day" and "week", and has none for "month".
      menu={(anchor, close) => <Menu items={set.map(([id, words]) => ({ id: `to-${id}`, label: words, checked: id === on, testID: `${testID}-${id}` }))} anchor={anchor} title={label} onSelect={(to) => { const found = set.find(([id]) => `to-${id}` === to); if (found !== undefined) onPick(found[0]); }} onDismiss={close} />}
    />
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    form: { gap: space.x4, marginTop: space.x4 },
    sample: { minHeight: 32, flexDirection: "row", alignItems: "center" },
    formula: { minHeight: 84 },
    quiet: { color: colors.muted },
    acts: { flexDirection: "row", gap: space.x2, marginTop: space.x1 },
  });
