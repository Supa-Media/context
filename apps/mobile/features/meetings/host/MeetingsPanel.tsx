import { useConvex } from "convex/react";

import type { GoogleConnection } from "../../console/google/GoogleConnectionsCard";
import { MeetingSettings } from "../../console/plugins/bundledEverywhere";
import { CloudTranscriptionSettings } from "../../console/settings/panels/CloudTranscriptionSettings";
import { DictationSettings } from "../../console/settings/panels/DictationSettings";
import { SettingsPage } from "../../console/settings/rows/SettingsRow";
import { settingsSectionLabel } from "../../console/settings/sections";
import { selectedContext, type ConsoleData } from "../../console/types";
import { ThisMachineCard } from "../components/ThisMachineCard";
import { askBeforeKey, askBeforeMs } from "../joinPreferences";
import { meetingsApp } from "../meetingsApp";
import { openMacApp, useCallAudioGivenUp } from "../screensHost";
import { calendarsOf, useJoinChoices } from "../../console/settings/panels/MeetingJoinSettings";

/** How the calendars offer to join: which don't, and how long before a meeting the Mac app asks, which null never does. */
interface Choices {
  readonly off: readonly string[];
  readonly askBeforeMs: number | null;
}
type Joining = { calendars: readonly string[]; choices: Choices; problem: boolean; onChange: (next: Choices) => void };

/** Context's part of Meetings in Settings: the rows more than Meetings uses, and what is kept on the person's account. */
export function MeetingsPanel({ data }: { data: ConsoleData }) {
  // No account in the demo, and no client where a page is only drawn.
  const account = useConvex() !== undefined && data.demo !== true;
  return account && selectedContext(data)?.kind === "personal" ? <WithCalendars data={data} connections={data.googleConnections} /> : <Panel data={data} joining={null} />;
}

function Panel({ data, joining }: { data: ConsoleData; joining: Joining | null }) {
  const kind = selectedContext(data)?.kind ?? "personal";
  const callAudio = { ...useCallAudioGivenUp(), onMacApp: openMacApp };
  return (
    <SettingsPage title={settingsSectionLabel("meetings")}>
      <MeetingSettings
        app={meetingsApp}
        personal={kind === "personal"}
        thisComputer={selectedContext(data)?.kind === "personal" ? <ThisMachineCard focus="meetings" /> : null}
        soundToWords={data.demo === true ? null : <><CloudTranscriptionSettings /><DictationSettings /></>}
        callAudio={callAudio}
        joining={joining}
      />
    </SettingsPage>
  );
}

function WithCalendars({ data, connections }: { data: ConsoleData; connections: readonly GoogleConnection[] }) {
  const { off, ask, problem, store } = useJoinChoices();
  const onChange = (next: Choices) => store(next.off, askBeforeKey(next.askBeforeMs));
  return <Panel data={data} joining={{ calendars: calendarsOf(connections), choices: { off, askBeforeMs: askBeforeMs(ask) }, problem, onChange }} />;
}
