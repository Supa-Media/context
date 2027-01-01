import { createContext, Fragment, useContext, useEffect, useRef, useState, type Ref } from "react";
import { StyleSheet, View } from "react-native";
import { FormError } from "../../../design/components/Input";
import { Loading } from "../../../design/components/Loading";
import { Switch } from "../../../design/components/Switch";
import { atName } from "../../format";
import { appsWaiting, type AppsWaiting, type ForWorkspace } from "../../plugins/appsWaiting";
import { appsAndTools, contextCountLabel, settingsErrorNote, type AppSwitches, type ContextPlugin, type ContextPluginsView } from "../../plugins/contextPlugins";
import { hasRoutines, stopsWords, useRoutineStops } from "../../plugins/routineStops";
import { RowButton, RowButtons, RowDetail, RowNote, RowProblem, SettingsGroup, SettingsPage, SettingsRow } from "../rows/SettingsRow";
import { settingsIconFor, type SettingsIconName } from "../rows/settingsDrawings";
import { settingsSectionLabel } from "../sections";
import { AppWaiting, type WaitingOnDevice } from "./AppWaiting";

/** What the apps have waiting, given by a fixture or a test that has no device to read it from. */
export const AppsWaitingOverride = createContext<AppsWaiting | null>(null);

/**
 * Context's own apps in one workspace, and their switches (Dev2, 2026-12-30:
 * "a page in settings where we can enable/disable these apps", without the
 * vault's Obsidian plugins, which stay on the Plugins page).
 *
 * An app's switch takes its screens and automatic work away for everybody, so
 * turning one off says what stops and what stays before it does. The second
 * group only decides what connected assistants can use, so those switches act
 * at once. A member reads On or Off and is shown no control.
 */
export function AppsPanel({ view, workspace, forHere }: { view: ContextPluginsView; workspace: string | null; forHere: ForWorkspace }) {
  const waiting = useContext(AppsWaitingOverride) ?? appsWaiting;
  const here = workspace === null ? "this workspace" : atName(workspace);
  return (
    <SettingsPage title={settingsSectionLabel("workspaceApps")}>
      {view.state === "loading" ? (
        <Loading place="pane" words="Loading apps" testID="apps-loading" />
      ) : view.state === "failed" ? (
        <FormError headline="Couldn't read this workspace's apps" next={`${view.reason} Nothing was changed.`} />
      ) : (
        // Keyed by workspace, so a question left open never carries over to another one.
        <Switches key={here} view={view} here={here} forHere={forHere} waiting={waiting} />
      )}
    </SettingsPage>
  );
}

type Ready = Extract<ContextPluginsView, { state: "ready" }>;

function Switches({ view, here, forHere, waiting }: { view: Ready; here: string; forHere: ForWorkspace; waiting: AppsWaiting }) {
  const { apps, tools } = appsAndTools(view.plugins);
  const unread = settingsErrorNote(view.settingsError);
  return (
    <>
      {unread === null ? null : <FormError headline="These settings couldn't be read" next={unread} />}
      {apps.length === 0 ? null : (
        <SettingsGroup title={`In ${here}`} aside={view.canManage ? contextCountLabel(apps.map(({ app }) => app)) : "Owners can change these"} testID="apps-installed">
          {apps.map((entry) => (
            <AppRow key={entry.app.id} entry={entry} view={view} here={here} forHere={forHere} useWaiting={waiting[entry.app.id]} />
          ))}
        </SettingsGroup>
      )}
      <SettingsGroup title="What assistants can use" aside={contextCountLabel(tools)} testID="apps-assistants">
        {tools.map((tool) => (
          <Fragment key={tool.id}>
            <SettingsRow
              icon={TOOL_ICONS[tool.id] ?? "plugin"}
              title={tool.name}
              control={<Toggle plugin={tool} label={tool.name} view={view} />}
              testID={`app-switch-row-${tool.id}`}
            />
            <NotSaved plugin={tool} view={view} />
          </Fragment>
        ))}
      </SettingsGroup>
    </>
  );
}

type UseWaiting = (here: ForWorkspace) => readonly WaitingOnDevice[];

/** What an app that is off still has on this device. It is this device's, so a member sees it too. */
function StillWaiting({ forHere, useWaiting, onGone }: { forHere: ForWorkspace; useWaiting: UseWaiting; onGone: () => void }) {
  return useWaiting(forHere).map((each) => <AppWaiting key={each.id} waiting={each} onGone={onGone} />);
}

function AppRow({ entry: { app, assistants }, view, here, forHere, useWaiting }: { entry: AppSwitches; view: Ready; here: string; forHere: ForWorkspace; useWaiting: UseWaiting | undefined }) {
  const [open, setOpen] = useState(false);
  const [asking, setAskingNow] = useState(false);
  const [counted, setCounted] = useState(false);
  const setAsking = (open: boolean) => {
    setCounted(false);
    setAskingNow(open);
  };
  const appSwitch = useRef<View>(null);
  // Where the keyboard goes for a member, who has no switch.
  const row = useRef<View>(null);
  const set = view.actions?.setEnabled;
  // The answered question leaves the page, so the keyboard goes back to the switch that asked it.
  const answered = () => {
    setAsking(false);
    appSwitch.current?.focus();
  };
  const hasMore = app.enabled && assistants !== null;
  return (
    <View ref={row} role="group" accessibilityLabel={app.name} tabIndex={-1} style={styles.app}>
      <SettingsRow
        icon={iconOf(app)}
        title={app.name}
        // A member reads Off where the switch would be, so it is not said twice.
        value={app.enabled || !view.canManage ? app.description : `Off. ${firstSentence(app.offMeans)}`}
        disclosure={hasMore ? { open: open && !asking, label: `${app.name} settings`, onToggle: () => { setAsking(false); setOpen(asking || !open); }, testID: `app-open-${app.id}` } : undefined}
        control={<Toggle plugin={app} label={app.name} view={view} switchRef={appSwitch} onPress={app.enabled ? () => setAsking(!asking) : undefined} />}
        testID={`app-row-${app.id}`}
      />
      <NotSaved plugin={app} view={view} />
      {/* Its own row may have been closed while the change was being saved. */}
      {assistants !== null && (asking || !open) ? <NotSaved plugin={assistants} view={view} /> : null}
      {asking && app.enabled ? (
        <RowDetail testID={`app-turn-off-${app.id}`}>
          <RowNote strong>{`Turn off ${app.name} for everyone in ${here}?`}</RowNote>
          {hasRoutines(app.id) ? <Stopping id={app.id} onCounted={() => setCounted(true)} /> : null}
          <RowNote>{app.offMeans}</RowNote>
          <RowButtons>
            <RowButton
              label="Turn off"
              accessibilityLabel={`Turn off ${app.name}`}
              kind="primary"
              // Nobody turns it off before the page has said how many stop.
              disabled={set === undefined || (hasRoutines(app.id) && !counted)}
              onPress={() => {
                answered();
                setOpen(false);
                set?.(app.id, false);
              }}
              testID={`app-turn-off-yes-${app.id}`}
            />
            <RowButton label="Keep on" accessibilityLabel={`Keep ${app.name} on`} onPress={answered} testID={`app-turn-off-no-${app.id}`} />
          </RowButtons>
        </RowDetail>
      ) : hasMore && open ? (
        <>
          <SettingsRow nested title={assistants.description} control={<Toggle plugin={assistants} label={assistants.description} view={view} />} testID={`app-switch-row-${assistants.id}`} />
          <NotSaved plugin={assistants} view={view} />
        </>
      ) : null}
      {app.enabled || useWaiting === undefined ? null : <StillWaiting forHere={forHere} useWaiting={useWaiting} onGone={() => (appSwitch.current ?? row.current)?.focus()} />}
    </View>
  );
}

/** How many routines stop with the app, counted as its question opens. `onCounted` also when it couldn't be. */
function Stopping({ id, onCounted }: { id: string; onCounted: () => void }) {
  const stops = useRoutineStops(id);
  const said = useRef(onCounted);
  said.current = onCounted;
  useEffect(() => {
    if (stops !== "counting") said.current();
  }, [stops]);
  return <RowNote testID={`app-stops-${id}`}>{stopsWords(stops)}</RowNote>;
}

// Focused only by code, so it draws no mark.
const styles = StyleSheet.create({ app: { outlineStyle: "none" } as never });

/** The switch, or the state in words for somebody who can't change it. Off while a change is being saved. */
function Toggle({ plugin, label, view, switchRef, onPress }: { plugin: ContextPlugin; label: string; view: Ready; switchRef?: Ref<View>; onPress?: () => void }) {
  if (!view.canManage) return <RowNote small>{plugin.enabled ? "On" : "Off"}</RowNote>;
  const set = view.actions?.setEnabled;
  return (
    <Switch
      ref={switchRef}
      value={plugin.enabled}
      label={view.pending === plugin.id ? `${label}, saving…` : label}
      disabled={set === undefined}
      onValueChange={(next) => (onPress === undefined ? set?.(plugin.id, next) : onPress())}
      testID={`app-switch-${plugin.id}`}
    />
  );
}

/** Under the switch it is about, which still shows what the workspace says. */
function NotSaved({ plugin, view }: { plugin: ContextPlugin; view: Ready }) {
  if (view.changeError?.id !== plugin.id) return null;
  return <RowProblem testID={`app-not-saved-${plugin.id}`}>{`That change wasn't saved. ${view.changeError.words}`}</RowProblem>;
}

/** What an app's `offMeans` leads with: what becomes of its notes. */
const firstSentence = (words: string) => words.split(/\.(?:\s|$)/, 1)[0];

const TOOL_ICONS: Readonly<Record<string, SettingsIconName>> = {
  "context-forms": "note",
  "context-images": "camera",
  "context-chats": "chat",
  "context-contacts": "person",
};

/** The drawing that has the app's own name, so this page names no app. */
function iconOf(app: ContextPlugin): SettingsIconName {
  return settingsIconFor(app.id.replace(/^context-app-/, "")) ?? "plugin";
}
