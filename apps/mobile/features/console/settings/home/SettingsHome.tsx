import { ROW_FACE } from "../../../design/components/ListRow";
import { useCallback, useEffect, useState } from "react";
import { useConvex, useQuery } from "convex/react";
import { ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { api } from "@context/convex/_generated/api";
import { Icon } from "../../../design/components/Icon";
import { useMenuAnchor } from "../../../design/components/menuAnchor";
import { densityFor } from "../../../app/frame";
import { AccountCard, type AccountCardAnchor } from "../../AccountCard";
import { usePhoneShell } from "../../phoneShell/PhoneShellContext";
import { useCopy } from "../../../design/useCopy";
import { CopiedTick } from "../../../design/components/CopiedTick";
import { useThemedStyles } from "../../../design/theme";
import { useTelemetryPreferences, type TelemetryPreferences } from "../../../observability/preferences";
import { atName } from "../../format";
import { useWorkspaceIcons } from "../../useWorkspaceIcons";
import { WorkspaceMark } from "../../WorkspaceMark";
import { selectedContext, type ConsoleContext, type ConsoleData } from "../../types";
import { AppearancePicker } from "../panels/AppearancePicker";
import { QuietHoursSource } from "../panels/TexHabits";
import { downloadEverything } from "../downloadEverything";
import { LiveRowValueSource, type LiveRowValues } from "../liveRowValues";
import { RowButton, SettingsGroup, SettingsPage, SettingsRow } from "../rows/SettingsRow";
import type { SettingsSectionKey, SettingsSectionSpec } from "../sections";
import { settingsHome, type HomeRow, type HomeSection } from "./homeModel";

/**
 * Settings as one page: every section on one scroll, each row a name, its
 * value and one action (Dev2, 2026-11-12; `homeModel.ts` holds what it says
 * and why), drawn with the same rows as the pages it opens
 * (`rows/SettingsRow.tsx`). Pressing a row asks for its section through the
 * same `onSelect` every `?settings=<key>` link uses.
 */
export function SettingsHome({
  data,
  sections,
  onSelect,
  onSwitchContext,
  onSignOut,
}: {
  data: ConsoleData;
  sections: readonly SettingsSectionSpec[];
  onSelect: (key: SettingsSectionKey) => void;
  onSwitchContext?: (slug: string) => void;
  onSignOut?: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const current = selectedContext(data);
  const personal = data.contexts.find((context) => context.kind === "personal" && context.role === "owner");
  const client = useConvex();
  // The phone shell's bar says "Settings" between its keys, as every page pushed there does.
  const named = usePhoneShell() !== null;
  const live = !data.demo && client !== undefined;
  const [values, setValues] = useState<LiveRowValues>({});
  const onValues = useCallback((next: LiveRowValues) => setValues(next), []);
  const [texLine, setTexLine] = useState<string | null>(null);
  const [quietHours, setQuietHours] = useState<string | null>(null);
  const home = settingsHome({
    data,
    sections,
    texLine,
    live: values,
    quietHours,
    reports: reportsLine(useTelemetryPreferences()),
    canSignOut: onSignOut !== undefined,
  });
  return (
    <ScrollView
      contentContainerStyle={styles.scroll}
      keyboardShouldPersistTaps="handled"
      testID="settings-sections"
    >
      {live && current !== null ? <LiveRowValueSource workspaceId={current.id} onValues={onValues} /> : null}
      {live ? <TexLineSource onLine={setTexLine} /> : null}
      {live && personal !== undefined ? <QuietHoursSource workspaceId={personal.id} handle={personal.slug} onQuietHours={setQuietHours} /> : null}
      <View style={styles.page}>
        <SettingsPage title={named ? null : "Settings"} titleTestID="settings-home-title">
          {home.map((section) => (
            <Section
              key={section.id}
              section={section}
              data={data}
              onSelect={onSelect}
              onSwitchContext={onSwitchContext}
              onSignOut={onSignOut}
            />
          ))}
        </SettingsPage>
      </View>
    </ScrollView>
  );
}

/** Crash reports and screen counts in a word; nothing before the switches have been read. */
export function reportsLine(prefs: TelemetryPreferences | null): string | null {
  if (prefs === null) return null;
  if (prefs.crashReports && prefs.screenCounts) return "On";
  return prefs.crashReports || prefs.screenCounts ? "Some on" : "Off";
}

/** Reads this person's Tex line. Mounted only where there is a client. */
function TexLineSource({ onLine }: { onLine: (line: string | null) => void }) {
  const home = useQuery(api.functions.texHome.mine, {});
  const line = home?.line ?? null;
  useEffect(() => onLine(line), [line, onLine]);
  return null;
}

function Section({
  section,
  data,
  onSelect,
  onSwitchContext,
  onSignOut,
}: {
  section: HomeSection;
  data: ConsoleData;
  onSelect: (key: SettingsSectionKey) => void;
  onSwitchContext?: (slug: string) => void;
  onSignOut?: () => void;
}) {
  const current = selectedContext(data);
  return (
    <SettingsGroup title={section.title} testID={`settings-group-${section.id}`}>
      {section.scope === "workspace" && current !== null ? (
        <WorkspacePicker
          contexts={data.contexts}
          current={current}
          onSwitch={(slug) => {
            if (slug !== current.slug) onSwitchContext?.(slug);
          }}
        />
      ) : null}
      {section.rows.map((entry) => (
        <HomeRowView key={entry.id} row={entry} data={data} onSelect={onSelect} onSignOut={onSignOut} />
      ))}
    </SettingsGroup>
  );
}

/** As wide as the longest "Someone else's · Can edit" beside a name. */
const SWITCH_WIDTH = 340;

/** "Shared · Owner": what kind of workspace, and what this person can do in it. */
export function workspaceCaption(context: ConsoleContext): string {
  const kind = context.kind === "shared" ? "Shared" : context.role === "owner" ? "Personal" : "Someone else's";
  const role = context.role === "owner" ? "Owner" : context.role === "editor" ? "Can edit" : "Can view";
  return `${kind} · ${role}`;
}

/**
 * The workspace the section below belongs to, and Switch, which opens the
 * others in the account menu's own card. Picking one switches the app to it, the same switch as the
 * account menu's.
 */
function WorkspacePicker({
  contexts,
  current,
  onSwitch,
}: {
  contexts: readonly ConsoleContext[];
  current: ConsoleContext;
  onSwitch: (slug: string) => void;
}) {
  const iconFor = useWorkspaceIcons();
  const compact = densityFor(useWindowDimensions().width) === "compact";
  const { ref, measure } = useMenuAnchor();
  const [anchor, setAnchor] = useState<AccountCardAnchor | null>(null);
  // Its right edge on the button's, which sits at the row's far end.
  const open = () => measure(({ x, y, width = 0, height = 0 }) => setAnchor({ x: x + width - SWITCH_WIDTH, y, width: SWITCH_WIDTH, height }));
  return (
    <>
      <SettingsRow
        title={atName(current.slug)}
        value={workspaceCaption(current)}
        picture={<WorkspaceMark label={atName(current.slug)} tone={current.status} icon={iconFor(current)} size={ROW_FACE} />}
        onPress={contexts.length > 1 ? open : undefined}
        control={
          contexts.length > 1 ? (
            <View ref={ref} collapsable={false}>
              <RowButton
                label="Switch"
                accessibilityLabel={`Workspace ${atName(current.slug)}. Switch workspace`}
                hasPopup="menu"
                expanded={anchor !== null}
                onPress={open}
                testID="settings-workspace-switcher"
              />
            </View>
          ) : null
        }
      />
      {anchor === null ? null : (
        <AccountCard
          name="Workspace"
          testID="settings-workspace-menu"
          anchor={anchor}
          touch={compact}
          onDismiss={() => setAnchor(null)}
          onSelect={(slug) => {
            setAnchor(null);
            onSwitch(slug);
          }}
          sections={[
            {
              key: "workspaces",
              rows: contexts.map((context) => ({
                id: context.slug,
                label: atName(context.slug),
                accessibilityLabel: `${atName(context.slug)}, ${workspaceCaption(context)}`,
                detail: workspaceCaption(context),
                leading: <WorkspaceMark label={atName(context.slug)} tone={context.status} icon={iconFor(context)} />,
                checked: context.id === current.id,
                testID: `settings-context-${context.slug}`,
              })),
            },
          ]}
        />
      )}
    </>
  );
}

function HomeRowView({
  row,
  data,
  onSelect,
  onSignOut,
}: {
  row: HomeRow;
  data: ConsoleData;
  onSelect: (key: SettingsSectionKey) => void;
  onSignOut?: () => void;
}) {
  const { action } = row;
  const inShell = usePhoneShell() !== null;
  const base = { title: row.title, value: row.line, icon: row.icon };
  switch (action.kind) {
    case "open": {
      const open = () => onSelect(action.key);
      return (
        <SettingsRow
          {...base}
          onPress={open}
          control={
            // In the phone's three tabs the row is the key, with the mark every row that opens a page has.
            inShell ? <Icon name="chevronRight" size={16} /> : <RowButton label={action.label} accessibilityLabel={`${action.label} ${row.title}`} onPress={open} testID={`settings-action-${row.id}`} />
          }
          testID={`settings-section-${row.id}`}
        />
      );
    }
    /* In-place actions keep to their own control, so a stray tap on the words never signs anybody out. */
    case "copy":
      return <SettingsRow {...base} control={<CopyButton text={action.text} label={`Copy ${row.title.toLowerCase()}`} testID={`settings-copy-${row.id}`} />} testID={`settings-row-${row.id}`} />;
    case "appearance":
      return <SettingsRow {...base} control={<AppearancePicker />} testID={`settings-row-${row.id}`} />;
    case "download":
      return <SettingsRow {...base} control={<RowButton label="Download" onPress={() => downloadEverything(data)} testID="settings-download" />} testID={`settings-row-${row.id}`} />;
    case "signOut":
      return <SettingsRow {...base} control={<RowButton label="Sign out" onPress={() => onSignOut?.()} testID="settings-sign-out" />} testID={`settings-row-${row.id}`} />;
  }
}

/** Copy, which says so in place for a moment. */
export function CopyButton({ text, label, testID }: { text: string; label: string; testID?: string }) {
  const { label: state, copied, copy } = useCopy(text, "Copy");
  return <RowButton label={state} accessibilityLabel={state === "Copy" ? label : state} onPress={copy} leading={<CopiedTick on={copied} />} testID={testID} />;
}

const makeStyles = () =>
  StyleSheet.create({
    scroll: { flexGrow: 1, paddingHorizontal: 20, paddingTop: 16, paddingBottom: 48 },
    page: { width: "100%", maxWidth: 600, alignSelf: "center" },
  });
