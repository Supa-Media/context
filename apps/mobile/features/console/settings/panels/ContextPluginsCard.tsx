import { FormError } from "../../../design/components/Input";
import { Switch } from "../../../design/components/Switch";
import { SettingsGroup, SettingsRow } from "../rows/SettingsRow";
import { contextCountLabel, settingsErrorNote, type ContextPlugin, type ContextPluginsView } from "../../plugins/contextPlugins";

/**
 * The plugins that ship with Context, and their switches.
 *
 * Drawn in every state the Obsidian half can be in: nothing here depends on
 * reading `.obsidian/`. Somebody who cannot manage them reads On or Off in the
 * switch's place.
 */
export function ContextPluginsCard({ view }: { view: ContextPluginsView }) {
  if (view.state === "loading") {
    return (
      <SettingsGroup title="From Context" testID="context-plugins-loading">
        <SettingsRow icon="plugin" title="Loading" />
      </SettingsGroup>
    );
  }
  if (view.state === "failed") {
    return (
      <SettingsGroup title="From Context" testID="context-plugins-failed">
        <FormError headline="Couldn't read this workspace's plugins" next={`${view.reason} Nothing was changed.`} />
      </SettingsGroup>
    );
  }
  const settings = settingsErrorNote(view.settingsError);
  return (
    <SettingsGroup title="From Context" aside={contextCountLabel(view.plugins)} testID="context-plugins">
      {settings ? <FormError headline="These are showing their defaults" next={settings} /> : null}
      {view.plugins.map((plugin) => (
        <ContextPluginRow
          key={plugin.id}
          plugin={plugin}
          canManage={view.canManage}
          busy={view.pending === plugin.id}
          onToggle={view.actions ? () => view.actions?.setEnabled(plugin.id, !plugin.enabled) : undefined}
        />
      ))}
    </SettingsGroup>
  );
}

function ContextPluginRow({
  plugin,
  canManage,
  busy,
  onToggle,
}: {
  plugin: ContextPlugin;
  canManage: boolean;
  busy: boolean;
  onToggle?: () => void;
}) {
  return (
    <SettingsRow
      icon="plugin"
      title={plugin.name}
      value={canManage ? null : plugin.enabled ? "On" : "Off"}
      testID={`context-plugin-${plugin.id}`}
      control={
        canManage ? (
          <Switch
            value={plugin.enabled}
            // The state rides on `checked`; while a write is in flight the name gains a word.
            label={busy ? `${plugin.name}, saving…` : plugin.name}
            disabled={busy || onToggle === undefined}
            onValueChange={() => onToggle?.()}
            testID={`context-plugin-toggle-${plugin.id}`}
          />
        ) : null
      }
    />
  );
}
