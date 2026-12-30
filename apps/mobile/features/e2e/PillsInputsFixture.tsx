import { ScrollView, View } from "react-native";
import { Pill, type PillTone } from "../design/components/Pill";
import { TextField } from "../design/components/Input";
import { Button } from "../design/components/Button";
import { Icon } from "../design/components/Icon";
import { Text } from "../design/components/Text";
import { useColors } from "../design/theme";
import { TimingPill as SearchTimingPill } from "../console/layout/EverywhereBar";
import { TimingPill as TurnTimingPill } from "../tex/history/TurnTiming";
import type { TurnTimingView } from "../tex/history/turnTiming";
import { NewFolderForm } from "../console/files/NewFolderForm";
import { TagsSheet } from "../console/files/TagsSheet";
import { RoutineEditor } from "../console/files/folderPage/areas/RoutineEditor";
import { SwipeChoice } from "../design/components/sketch/SwipeChoice";
import { HEARD_CHOICES, HeardFieldView } from "../onboarding/steps/HeardChips";
import { ToastHost } from "../design/components/Toast";

/**
 * The shared Pill and TextField, and the callers moved onto them, for
 * before/after review of Standardized UI step 3 (pills and inputs, Dec 6,
 * 2026). Invented values only; nothing here reads the control plane. The
 * dialogs whose fields moved are on `screen=dialogs`.
 *
 * `/e2e-fixture?screen=pills-inputs[&at=new-folder|tags|routine|chips|undo]`
 *
 * `at=tags` is a folder's Tags dialog, `at=routine` a routine's editor.
 *
 * `at=undo` shows the Undo line (the UI/UX guide, section 3): a move with its
 * Undo, and a failure with no way back, over a page of rows.
 *
 * `at=chips` puts the two looks a choice chip has today side by side, on the
 * same words, for the one-look call: the pencil loop (⌘K's workspace chips)
 * and the capsule (the sign-up question).
 */
export function PillsInputsFixture({ at }: { at?: string }) {
  const colors = useColors();
  const none = () => {};
  const tones: PillTone[] = ["neutral", "accent", "ok", "warn", "crit"];
  const turn = (totalMs: number, slow: boolean) => ({ totalMs, slow }) as unknown as TurnTimingView;
  const search = (total: number) => ({ total, words: 120, meaning: 300, travel: 80, workspaces: [] });
  if (at === "tags") {
    const known = ["planning", "menus", "suppliers", "permits"].map((tag, index) => ({ tag, count: index + 1 }));
    return <TagsSheet name="Harbor refit" initial={["planning", "menus"]} known={known} workspaceLabel="Northwind" onCancel={none} onSave={async () => null} />;
  }
  if (at === "routine") {
    const draft = { name: "Pipeline check", repeats: "Weekly" as const, folder: "weekly", days: [0], times: ["9 am"], everyHours: 1, paused: false, monthDay: null };
    return (
      <View style={{ flex: 1, backgroundColor: colors.ground, padding: 24, maxWidth: 420 }}>
        <RoutineEditor area="growth" root="areas" draft={draft} path="areas/growth/weekly/a.md" onChange={async () => null} onDone={none} />
      </View>
    );
  }
  if (at === "undo") {
    return (
      <View style={{ flex: 1, backgroundColor: colors.ground }} testID="pills-inputs-undo">
        <View style={{ padding: 24, gap: 12, maxWidth: 720 }}>
          {["Harbor refit", "Menu costing", "Supplier audit", "Terrace permit"].map((name) => (
            <Text key={name}>{name}</Text>
          ))}
        </View>
        <ToastHost
          toasts={[
            { id: "moved", message: 'Moved "Harbor refit" to the archive.', undo: none },
            { id: "failed", message: "Couldn't save the rename. Try again.", tone: "crit" },
          ]}
          onDismiss={none}
        />
      </View>
    );
  }
  if (at === "chips") {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: colors.ground }} contentContainerStyle={{ padding: 24, gap: 16, maxWidth: 720 }} testID="pills-inputs-chips">
        <Text variant="eyebrow">A · Pencil loop (SwipeChoice, as in ⌘K)</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
          {HEARD_CHOICES.map((choice) => (
            <SwipeChoice key={choice.value} label={choice.label} on={choice.value === "friend"} onPress={none} />
          ))}
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
          {["All workspaces", "@launch-team", "@family"].map((label, i) => (
            <SwipeChoice key={label} label={label} on={i === 0} onPress={none} />
          ))}
        </View>
        <Text variant="eyebrow">B · Select field (as in the sign-up question)</Text>
        <HeardFieldView answered="friend" onAnswer={() => Promise.resolve()} />
      </ScrollView>
    );
  }
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.ground }} contentContainerStyle={{ padding: 24, gap: 20, maxWidth: 720 }} testID="pills-inputs-fixture">
      <Text variant="eyebrow">Pills</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {tones.map((tone) => (
          <Pill key={tone} tone={tone}>{tone === "accent" ? "Yours" : tone === "ok" ? "Live" : tone === "warn" ? "Draft" : tone === "crit" ? "Not saved" : "Nothing captured"}</Pill>
        ))}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {tones.map((tone) => (
          <Pill key={tone} tone={tone} dot>{tone === "ok" ? "Connected" : tone === "warn" ? "Not verified" : tone === "crit" ? "Not working" : tone === "accent" ? "On" : "Off"}</Pill>
        ))}
        <Pill dashed>Not measured</Pill>
      </View>
      <Text variant="eyebrow">Timing pills</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <SearchTimingPill timing={search(420)} settled open={false} onToggle={none} />
        <SearchTimingPill timing={search(2400)} settled open={false} onToggle={none} />
        <TurnTimingPill view={turn(4200, false)} open={false} onPress={none} id="a" />
        <TurnTimingPill view={turn(12400, true)} open onPress={none} id="b" />
      </View>
      <Text variant="eyebrow">Fields</Text>
      <View style={{ gap: 12 }}>
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
          <TextField label="Filter" labelHidden size="sm" placeholder="Filter rows" containerStyle={{ flex: 1 }} />
          <Button label="Apply" size="sm" />
        </View>
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
          <TextField
            label="Search answers"
            labelHidden
            size="md"
            placeholder="Search answers"
            leading={<Icon name="search" size={14} />}
            containerStyle={{ flex: 1 }}
          />
          <Button label="Search" size="md" kind="primary" />
        </View>
        <TextField label="Display name" value="Launch team" onChangeText={none} hint="Shown to everyone in the workspace." />
        <TextField label="Address" value="not an address" onChangeText={none} error="That isn't an email address." />
      </View>
      {at === "new-folder" ? (
        <NewFolderForm folder="projects" folders={["projects", "areas"]} rootLabel="Launch team" onCancel={none} onCreate={none} />
      ) : null}
    </ScrollView>
  );
}
