import { FormError } from "../../../design/components/Input";
import { useState } from "react";
import { View } from "react-native";
import { Switch } from "../../../design/components/Switch";
import { ContextPluginsCard } from "./ContextPluginsCard";
import { PluginDetail } from "./PluginDetail";
import { PluginBrowse } from "./PluginBrowse";
import { RowButton, RowControls, RowProblem, SettingsGroup, SettingsPage, SettingsRow } from "../rows/SettingsRow";
import { settingsSectionLabel } from "../sections";
import type { RuntimeView } from "../../plugins/runtime";
import type { BrowseView } from "../../plugins/lifecycle";
import { approvalOffer, standingFor, type GrantsView } from "../../plugins/grants";
import { runtimeFor } from "../../plugins/runtime";
import { pluginRowControl, pluginRowSummary } from "../../plugins/pluginRow";
import { usePluginPower } from "../../plugins/usePluginPower";
import { installsFailureNote, installedRows, type ManagedInstallsView } from "../../plugins/managedInstalls";
import type { ContextPluginsView } from "../../plugins/contextPlugins";
import { foundLabel, groupPlugins, scanCoverage, verdictHeading, type ConsolePlugin, type PluginsView } from "../../plugins/plugins";

/**
 * Settings › Plugins: every plugin this workspace has, from either place.
 *
 * Context's own first, as switches; then the ones from Obsidian, with the
 * check that reads them and the way to add another. Nothing about Context's
 * own depends on reading somebody's plugin directory, so they are drawn in
 * every state that read can be in, and so is Add a plugin: browsing the
 * registry is not a read of `.obsidian/` either.
 *
 * Reaching the registry, and opening every bundle in a vault, each wait for a
 * deliberate press.
 */
export function PluginsPanel({
  view,
  contextPlugins,
  installs,
  grants,
  browse,
  runtime,
}: {
  view: PluginsView;
  contextPlugins: ContextPluginsView;
  /** What Context has installed here, read on arrival: the names, never whether they run. See `managedInstalls.ts`. */
  installs: ManagedInstallsView;
  grants: GrantsView;
  browse: BrowseView;
  runtime: RuntimeView;
}) {
  /*
    Which plugin is open, as an id rather than the object: an id survives a
    re-scan, and a plugin that is genuinely gone falls back to the list rather
    than leaving a page about something that is not there.
  */
  const [detail, setDetail] = useState<string | null>(null);
  const opened =
    detail === null || view.state !== "ready"
      ? null
      : (view.inventory.plugins.find((plugin) => plugin.id === detail) ?? null);

  if (opened !== null) {
    return (
      <View testID="plugins-panel">
        <PluginDetail plugin={opened} grants={grants} browse={browse} runtime={runtime} onBack={() => setDetail(null)} />
      </View>
    );
  }

  return (
    <View testID="plugins-panel">
      <SettingsPage title={settingsSectionLabel("plugins")}>
        <ContextPluginsCard view={contextPlugins} />
        <SettingsGroup title="From Obsidian" testID="plugins-vault">
          {/* Once the scan is ready every install is listed by it, with a verdict. */}
          {view.state === "ready" ? null : <InstalledPlugins view={installs} />}
          <VaultInventory view={view} grants={grants} runtime={runtime} onOpen={setDetail} />
          <PluginBrowse
            view={browse}
            /*
              What is already in the bucket, from whichever read has an answer:
              a registry row for something installed here must not say Install.
            */
            installed={view.state === "ready" ? view.inventory.plugins : installedRows(installs)}
          />
        </SettingsGroup>
      </SettingsPage>
    </View>
  );
}

/** What Context has installed here, named before anything is scanned. */
function InstalledPlugins({ view }: { view: ManagedInstallsView }) {
  if (view.state === "withheld" || view.state === "loading") return null;
  if (view.state === "failed") {
    return (
      <SettingsRow
        icon="plugin"
        title="Couldn't read what Context installed"
        value={installsFailureNote(view.reason)}
        wrap
        testID="plugins-installed-failed"
      />
    );
  }
  if (view.installs.length === 0) return null;
  return (
    <View testID="plugins-installed">
      {view.installs.map((install) => (
        // No release on record is an install that stopped partway, which is worth seeing and is not a version.
        <SettingsRow key={install.id} icon="plugin" title={install.id} value={install.version ?? "Unfinished"} />
      ))}
    </View>
  );
}

/** What the check found, and the press that runs it. */
function VaultInventory({
  view,
  grants,
  runtime,
  onOpen,
}: {
  view: PluginsView;
  grants: GrantsView;
  runtime: RuntimeView;
  onOpen: (id: string) => void;
}) {
  switch (view.state) {
    case "withheld":
      return <SettingsRow icon="shield" title="Only an owner can see these" testID="plugins-withheld" />;
    case "loading":
      return <SettingsRow icon="shield" title="Checking what plugins can do" value="Read, never run" testID="plugins-loading" />;
    case "idle":
      return (
        <SettingsRow
          icon="shield"
          title="Check what plugins can do"
          testID="plugins-idle"
          control={
            <RowButton
              label="Check"
              accessibilityLabel="Check what plugins can do. They are read, never run."
              disabled={view.actions === undefined}
              onPress={() => view.actions?.read()}
              testID="plugins-check"
            />
          }
        />
      );
    case "failed":
      return (
        <View testID="plugins-failed">
          {/* The provider's own reason, then the sentence that bounds it. */}
          <FormError headline="Couldn't read the plugins in this workspace" next={`${view.reason} Your notes aren't affected.`} />
        </View>
      );
  }

  const { inventory } = view;
  const again = view.actions ? (
    <RowButton label="Check" accessibilityLabel="Check the plugins again" onPress={view.actions.read} testID="plugins-check" />
  ) : null;

  if (inventory.found === 0) {
    return (
      <SettingsRow
        icon="shield"
        title="No plugins found"
        value="If your vault has some, include the .obsidian folder in its sync"
        wrap
        control={again}
        testID="plugins-empty"
      />
    );
  }

  return (
    <View testID="plugins-ready">
      {groupPlugins(inventory.plugins).flatMap((group) =>
        group.plugins.map((plugin) => (
          <PluginRow key={plugin.id} plugin={plugin} grants={grants} runtime={runtime} onOpen={() => onOpen(plugin.id)} />
        )),
      )}
      <SettingsRow
        icon="shield"
        title="Check what plugins can do"
        value={[foundLabel(inventory), scanCoverage(inventory), `checked ${inventory.checkedAt.slice(0, 10)}`].filter(Boolean).join(" · ")}
        control={again}
      />
    </View>
  );
}

/**
 * One plugin: what it is doing, and its switch or the way in.
 *
 * `pluginRowSummary` decides both halves: why a running plugin outranks the
 * scan, and why some presses act and others open the page. Everything longer
 * is on the plugin's own page.
 */
function PluginRow({
  plugin,
  grants,
  runtime,
  onOpen,
}: {
  plugin: ConsolePlugin;
  grants: GrantsView;
  runtime: RuntimeView;
  onOpen: () => void;
}) {
  const power = usePluginPower(plugin, runtime);
  /*
    `undefined` while either list is still loading, which `pluginRowSummary`
    reads as "do not guess": a row that assumed "never approved" would offer to
    enable a plugin that is already running.
  */
  const standing = grants.grants === undefined ? null : standingFor(plugin, grants.grants);
  const state = runtime.states === undefined ? null : runtimeFor(plugin, runtime.states);
  const { status, primary } = pluginRowSummary({
    plugin,
    standing,
    state,
    canPower: runtime.actions !== undefined,
    canGrant: grants.actions !== undefined,
    approvable: approvalOffer(plugin, grants.egress).kind === "available",
  });
  const control = pluginRowControl(primary);

  return (
    <>
      <SettingsRow
        icon="plugin"
        title={plugin.name}
        value={[plugin.version, status?.label ?? verdictHeading(plugin.verdict)].filter(Boolean).join(" · ")}
        testID={`plugin-row-${plugin.id}`}
        control={
          <RowControls>
            <RowButton label="Details" accessibilityLabel={`Details of ${plugin.name}`} onPress={onOpen} testID={`plugin-details-${plugin.id}`} />
            {control?.kind === "switch" ? (
              <Switch
                value={control.on}
                // While a press is in flight the name gains a word: "dimmed" alone does not say anything is happening.
                label={power.busy ? `${plugin.name}, working…` : plugin.name}
                disabled={power.busy}
                onValueChange={() => void power.act(control.action)}
                testID={`plugin-switch-${plugin.id}`}
              />
            ) : null}
          </RowControls>
        }
      />
      {power.failure ? <RowProblem>{power.failure}</RowProblem> : null}
    </>
  );
}
