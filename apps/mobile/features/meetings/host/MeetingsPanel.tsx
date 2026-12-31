import { useEffect, useState } from "react";
import { useConvex } from "convex/react";

import type { GoogleConnection } from "../../console/google/GoogleConnectionsCard";
import { meetingScreens } from "../../console/plugins/bundledScreens";
import { CloudTranscriptionSettings } from "../../console/settings/panels/CloudTranscriptionSettings";
import { DictationSettings } from "../../console/settings/panels/DictationSettings";
import { calendarsOf, useMeetingJoinChoices } from "../../console/settings/panels/MeetingJoinSettings";
import { SettingsPage } from "../../console/settings/rows/SettingsRow";
import { settingsSectionLabel } from "../../console/settings/sections";
import { selectedContext, type ConsoleData } from "../../console/types";
import { askForCallAudioAgain, browserName, callAudioGivenUp, onCallAudioMemory, readCallAudioMemory, STOP_ASKING_AFTER } from "../capture";
import { ThisMachineCard } from "../components/ThisMachineCard";
import { askBeforeKey, askBeforeMs } from "../joinPreferences";
import { meetingsApp } from "../meetingsApp";
import { openMacApp } from "../screensHost";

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
  const { MeetingSettings } = meetingScreens();
  const kind = selectedContext(data)?.kind ?? "personal";
  const [memory, setMemory] = useState(readCallAudioMemory);
  useEffect(() => onCallAudioMemory(() => setMemory(readCallAudioMemory())), []);
  const browser = browserName();
  const callAudio = {
    givenUp: callAudioGivenUp(memory) ? { browser: browser === "This browser" ? null : browser, meetings: STOP_ASKING_AFTER } : null,
    onAskAgain: askForCallAudioAgain,
    onMacApp: openMacApp,
  };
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
  const { off, ask, problem, store } = useMeetingJoinChoices();
  const onChange = (next: Choices) => store(next.off, askBeforeKey(next.askBeforeMs));
  return <Panel data={data} joining={{ calendars: calendarsOf(connections), choices: { off, askBeforeMs: askBeforeMs(ask) }, problem, onChange }} />;
}
