import { StyleSheet, View } from "react-native";
import { Grow, Row } from "../../../design/components/Card";
import { FormError } from "../../../design/components/Input";
import { Hint } from "../../../design/components/Field";
import { StatusWords } from "../../../design/components/StatusWords";
import { Switch } from "../../../design/components/Switch";
import { Text } from "../../../design/components/Text";
import { space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import {
  CONTEXT_LEAD,
  contextCountLabel,
  contextEmptyNote,
  filterContextPlugins,
  manageBlocker,
  settingsErrorNote,
  switchConsequence,
  type ContextPlugin,
  type ContextPluginsView,
} from "../../plugins/contextPlugins";

/**
 * The plugins that ship with Context, and their switches.
 *
 * ## It is drawn in every state the vault half can be in
 *
 * This is the whole reason the panel was restructured rather than extended.
 * Every early return in `PluginsPanel` used to end the screen — a member saw
 * "only an owner can read this", a bucket with no `.obsidian/` saw "no plugins
 * in this bucket" — and in each of those a context was running four plugins
 * that had no row anywhere. Nothing here depends on reading `.obsidian/`, so
 * nothing here is behind that read.
 *
 * ## Two marks per row, never colour alone
 *
 * On/off is a word with a mark, never colour alone: "On" in status words with
 * the green pencil underline, "Off" in quiet words (UI/UX guide, sections 2 and
 * 7: no pills or dots).
 *
 * The control beside it is a real `Switch`. This paragraph used to say there
 * was no such primitive and that this was not the screen to invent one on,
 * which was true until a switch was added for the vault list — so the control is
 * no longer a button reading "Turn off", which made the reader compute the
 * state from a verb and put a control in the future tense beside a pill in the
 * present. `role="switch"` with `checked` is what a screen reader wants for
 * this, and it is two marks by itself: the knob has a side as well as a fill.
 *
 * ## The consequence is above the button, always
 *
 * `switchConsequence` prints for both states wherever there is a switch. A switch whose cost only appears
 * after it has been pressed is a switch somebody presses to find out, and this
 * one changes what every connected client of every member can do.
 */
export function ContextPluginsCard({
  view,
  query,
}: {
  view: ContextPluginsView;
  query: string;
}) {
  const styles = useThemedStyles(makeStyles);

  if (view.state === "loading") {
    return (
      <View testID="context-plugins-loading">
        <Text variant="rowTitle">Reading this context&apos;s plugins</Text>
        <Text variant="rowSub" style={styles.lead}>
          One small file beside your notes records which of them you have turned off.
        </Text>
      </View>
    );
  }

  if (view.state === "failed") {
    return (
      <View testID="context-plugins-failed">
        <FormError
          headline="Couldn't read this context's plugins"
          next={`${view.reason} — your notes are unaffected, and nothing was changed.`}
        />
      </View>
    );
  }

  const shown = filterContextPlugins(view.plugins, query);
  const blocker = manageBlocker(view.canManage);
  const settings = settingsErrorNote(view.settingsError);

  return (
    <View testID="context-plugins" style={styles.card}>
      <Row style={styles.head}>
        <Grow>
          <Text variant="listGroup">From Context</Text>
          <Text variant="rowSub">{CONTEXT_LEAD}</Text>
        </Grow>
        <StatusWords tone="quiet">{contextCountLabel(view.plugins)}</StatusWords>
      </Row>

      {settings ? (
        <View style={styles.notice} testID="context-plugins-settings-error">
          <FormError headline="These are showing their defaults" next={settings} />
        </View>
      ) : null}

      {shown.length === 0 ? (
        <Text variant="rowSub" style={styles.empty} testID="context-plugins-empty">
          {contextEmptyNote(query)}
        </Text>
      ) : (
        shown.map((plugin) => (
          <ContextPluginRow
            key={plugin.id}
            plugin={plugin}
            canManage={view.canManage}
            busy={view.pending === plugin.id}
            onToggle={
              view.actions
                ? () => view.actions?.setEnabled(plugin.id, !plugin.enabled)
                : undefined
            }
          />
        ))
      )}

      {blocker ? (
        <Hint style={styles.hint}>
          <Text variant="hint">{blocker}</Text>
        </Hint>
      ) : null}
    </View>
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
  const styles = useThemedStyles(makeStyles);
  const control = canManage ? (
    <Switch
      value={plugin.enabled}
      /*
        The plugin, not the verb and not the state: `checked` carries the
        state, and a name that repeats it goes stale the moment somebody flicks
        it. While a write is in flight the name gains a word rather than losing
        one: the control is disabled, and "dimmed" on its own does not say
        whether anything is happening.
      */
      label={busy ? `${plugin.name}, saving\u2026` : plugin.name}
      disabled={busy || onToggle === undefined}
      onValueChange={() => onToggle?.()}
      testID={`context-plugin-toggle-${plugin.id}`}
    />
  ) : (
    <StatusWords tone={plugin.enabled ? "ok" : "quiet"}>{plugin.enabled ? "On" : "Off"}</StatusWords>
  );

  /*
    The mock's settings row: the name and its control on one line, one muted
    line under it. The consequence stays on the row in both states (property 2
    above), as the hint under that; the id, version and tool names live in the
    plugin's own page and in what an AI client lists, not here.
  */
  return (
    <View testID={`context-plugin-${plugin.id}`}>
      <Row divided style={styles.pluginRow}>
        <Grow>
          <Row style={styles.titleRow}>
            <Grow>
              <Text variant="rowTitle">{plugin.name}</Text>
              <Text variant="rowSub" style={styles.line} numberOfLines={2}>
                {plugin.description}
              </Text>
            </Grow>
            {control}
          </Row>
          {canManage ? (
            /*
              The consequence sits above the switch it warns about (property 2).
              A reader with no switch has nothing to press, so the row stays the
              mock's two lines: the state is the word beside the name.
            */
            <Text variant="hint" style={styles.close}>
              {switchConsequence(plugin)}
            </Text>
          ) : null}
        </Grow>
      </Row>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    card: { marginTop: 11 },
    lead: { marginTop: 6 },
    head: { alignItems: "flex-start", gap: 12 },
    notice: { marginTop: 11 },
    empty: { marginTop: 11 },
    pluginRow: { alignItems: "flex-start" },
    titleRow: { alignItems: "flex-start", gap: 12 },
    meta: { marginTop: 2, color: colors.muted },
    line: { marginTop: 4 },
    close: { marginTop: 7 },
    action: { marginTop: space.x3, alignItems: "flex-start" },
    hint: { marginTop: 12 },
  });
