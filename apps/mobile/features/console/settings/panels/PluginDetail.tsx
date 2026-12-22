import { useState } from "react";
import { View } from "react-native";
import { RowButton, RowDetail, RowNote, SettingsGroup, SettingsPage, SettingsRow } from "../rows/SettingsRow";
import { PluginGrantCard } from "./PluginGrantCard";
import { PluginManagedCard } from "./PluginManagedCard";
import { PluginRuntimeCard } from "./PluginRuntimeCard";
import type { RuntimeView } from "../../plugins/runtime";
import type { BrowseView } from "../../plugins/lifecycle";
import type { GrantsView } from "../../plugins/grants";
import {
  FLOOR_NOTE,
  SCOPE_NOTE,
  limitationSummary,
  namedEvidence,
  pluginBlurb,
  readLabel,
  routeOut,
  runsHereNote,
  sourceNote,
  verdictBlurb,
  verdictHeading,
  type ConsolePlugin,
} from "../../plugins/plugins";

/**
 * One plugin, at length — which is where all of this always belonged.
 *
 * ## Why this screen exists
 *
 * Every sentence below used to be on the row. A single plugin occupied most of
 * a phone screen: the author's blurb, the named findings, the hosts it calls,
 * a fold of limitations, the scan's notes, what was read, where it came from,
 * the route out, and three cards of controls. Reported as "soooo much jargon
 * text — people just want to enable or disable a plugin", and the reader is
 * right twice over: the list is for deciding which plugin, and none of this
 * helps with that.
 *
 * So the list answers "is it on, and what turns it on", and everything that
 * answers "what is this, and what will it be allowed to do" is here, one press
 * away, in the order somebody actually asks it:
 *
 *  1. **What it is** — the author's own sentence, then its id and version.
 *  2. **What the scan found** — the verdict in full, its findings, the hosts it
 *     names, and the limits, because this is what consent is given against.
 *  3. **What it can do and whether it is running** — the three cards, unchanged.
 *
 * ## Nothing was shortened to fit
 *
 * Deliberately. The wall was a placement problem, not a wording one, and the
 * wording is load-bearing: `FLOOR_NOTE` says a verdict is a floor rather than a
 * guarantee, `routeOut` keeps a row from ending on a refusal, `limitationSummary`
 * counts limits rather than claiming things are broken. Every one of those
 * survives here in full. A person who wanted the detail gets all of it; a
 * person who wanted a switch never sees it.
 */
export function PluginDetail({
  plugin,
  grants,
  browse,
  runtime,
  onBack,
}: {
  plugin: ConsolePlugin;
  grants: GrantsView;
  browse: BrowseView;
  runtime: RuntimeView;
  onBack: () => void;
}) {
  /*
    Still a fold, and still closed. The list is no longer the thing it was
    protecting — but five sentences of "not yet, so that part will not work"
    between a plugin's name and its controls is a wall wherever it is drawn.
  */
  const [limitsOpen, setLimitsOpen] = useState(false);
  const findings = namedEvidence(plugin);
  const read = readLabel(plugin);
  const route = routeOut(plugin.verdict);
  const pending = runsHereNote(plugin.verdict);
  const limits = limitationSummary(plugin.limitations);
  const blurb = pluginBlurb(plugin);
  const from = sourceNote(plugin);

  return (
    <View testID={`plugin-detail-${plugin.id}`}>
      <SettingsPage title={plugin.name}>
        <SettingsGroup>
          <SettingsRow
            icon="plugin"
            title="All plugins"
            control={<RowButton label="Back" accessibilityLabel="Back to all plugins" onPress={onBack} testID="plugin-detail-back" />}
          />
          <SettingsRow
            icon="pencil"
            title="About"
            value={[plugin.version, plugin.author].filter(Boolean).join(" · ") || plugin.id}
          />
          {blurb || from ? (
            <RowDetail>
              {blurb ? <RowNote testID={`plugin-blurb-${plugin.id}`}>{blurb}</RowNote> : null}
              {from ? <RowNote>{from}</RowNote> : null}
            </RowDetail>
          ) : null}
        </SettingsGroup>

        {/* What reading this bundle found. Consent is given against it, so none of it is shortened. */}
        <SettingsGroup title="What it can do here">
          <SettingsRow icon="shield" title={verdictHeading(plugin.verdict)} value={read} />
          <RowDetail>
            <RowNote>{verdictBlurb(plugin.verdict)}</RowNote>
            {plugin.manifestError ? <RowNote>{plugin.manifestError}</RowNote> : null}
            {findings.map((finding) => (
              <RowNote key={finding.id}>{`${finding.id}: ${finding.reason}`}</RowNote>
            ))}
            {plugin.hosts && plugin.hosts.length > 0 ? <RowNote>{`Hosts it names: ${plugin.hosts.join(", ")}`}</RowNote> : null}
            {limits === null || limitsOpen
              ? plugin.limitations.map((limitation, index) => <RowNote key={`limitation-${index}`}>{limitation}</RowNote>)
              : null}
            {plugin.notes.map((note, index) => (
              <RowNote key={`note-${index}`}>{note}</RowNote>
            ))}
            {/* Exactly one of two things: the route that still works, or the note that it runs here. */}
            <RowNote>{route ?? pending}</RowNote>
            <RowNote>{SCOPE_NOTE}</RowNote>
            <RowNote>{FLOOR_NOTE}</RowNote>
          </RowDetail>
          {limits !== null ? (
            <SettingsRow
              nested
              title={limits}
              control={
                <RowButton
                  label={limitsOpen ? "Close" : "View"}
                  expanded={limitsOpen}
                  accessibilityLabel={limitsOpen ? "Hide the limits" : limits}
                  onPress={() => setLimitsOpen((was) => !was)}
                  testID="plugin-limits"
                />
              }
            />
          ) : null}
        </SettingsGroup>

        <SettingsGroup title="Access">
          <PluginRuntimeCard plugin={plugin} view={runtime} grants={grants} />
          <PluginGrantCard plugin={plugin} view={grants} runtime={runtime} />
          <PluginManagedCard plugin={plugin} view={browse} />
        </SettingsGroup>
      </SettingsPage>
    </View>
  );
}
