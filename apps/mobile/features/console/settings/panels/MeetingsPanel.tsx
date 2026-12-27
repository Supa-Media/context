import { useEffect, useState } from "react";
import { Linking } from "react-native";

import { selectedContext, type ConsoleData } from "../../types";
/*
  Component and constants by their own paths rather than the meetings barrel:
  that barrel re-exports `useMeetingFlow`, which imports `expo-router`, and a
  navigator has no business in a settings panel. `destination.ts` and
  `DestinationSheet.tsx` are both free of it.
*/
import { ThisMachineCard } from "../../../meetings/components/ThisMachineCard";
import { useMeetingsSnapshot } from "../../../meetings/useMeetings";
import {
  MAC_APP_URL,
  STOP_ASKING_AFTER,
  askForCallAudioAgain,
  browserName,
  callAudioGivenUp,
  onCallAudioMemory,
  readCallAudioMemory,
} from "../../../meetings/capture";
import { loadedFolders } from "../../files/browser";
import { CloudTranscriptionSettings } from "./CloudTranscriptionSettings";
import { DictationSettings } from "./DictationSettings";
import { MeetingsDestination } from "./MeetingsDestination";
import { MeetingJoinSettings } from "./MeetingJoinSettings";
import { RowButton, RowDetail, RowNote, SettingsGroup, SettingsPage, SettingsRow } from "../rows/SettingsRow";
import { settingsSectionLabel } from "../sections";
import {
  CALL_AUDIO_PICKER_SENTENCE,
  MIC_ONLY_LINE,
} from "../../../meetings/disclosure";

/**
 * Meetings: recording on this Mac, and where the notes land.
 *
 * **The one panel of the four that is not a refusal on a workspace**, and the
 * reason is a rule rather than an oversight. A mailbox, a calendar and a chat
 * history belong to a person and cannot be attached to a shared bucket at all.
 * A meeting *note* is different: `features/meetings/destination.ts` offers the
 * context you are looking at as a real second choice, with its audience named
 * on the row. So a workspace has a true answer here — "meetings can land here,
 * and they do not by default" — where the other three have only a wall.
 *
 * What is still personal-only is **this Mac**. The machine card is a
 * machine-level thing, and the grant it draws was minted for whichever context
 * the control plane resolved rather than for whichever context the console
 * happens to be showing. Drawing it under a workspace's heading would let a
 * reader conclude that this laptop sends its recordings *there*, which is the
 * exact failure `destination.ts` exists to prevent, arriving through a
 * settings panel instead of through a record button.
 *
 * ## This pane is where the two questions live now
 *
 * There used to be a sheet in front of every recording that asked where the
 * meeting should go and offered the whole-call switch. It is gone — pressing
 * New meeting records — so both answers moved here, which is the trade the
 * owner asked for: *"no need to ask people it will just confuse them"*. The
 * folder is a per-context setting. The machine's own audio is not a setting at
 * all any more: it is always recorded (`CallAudio` below says why). The
 * sentence about what happens to the audio is said here too, once, instead of
 * in front of every conversation.
 */
export function MeetingsPanel({
  data,
}: {
  data: ConsoleData;
}) {
  const current = selectedContext(data);
  const personal = current?.kind === "personal";

  return (
    <SettingsPage title={settingsSectionLabel("meetings")}>
      <SettingsGroup>
        {personal ? <ThisMachineCard focus="meetings" /> : null}
        {/*
          The sheet still asks before every recording ("asked every time").
          What is settable is the folder its first offer names.
        */}
        <MeetingsDestination
          workspaceId={current?.id ?? null}
          kind={current?.kind ?? "personal"}
          role={current?.role}
          folder={current?.meetingsFolder}
          folders={loadedFolders(data.files.listings)}
        />
        {/* On the account, so it is here whichever workspace is open. */}
        {data.demo !== true ? <CloudTranscriptionSettings /> : null}
        {data.demo !== true ? <DictationSettings /> : null}
        <AudioRow />
      </SettingsGroup>

      {personal && data.demo !== true ? <MeetingJoinSettings connections={data.googleConnections} /> : null}
    </SettingsPage>
  );
}

/**
 * What a recording keeps, said once, in one line.
 *
 * The machine's own audio is always recorded where a build can take it (the
 * owner's decision, 2026-10-01), so there is no switch to explain. The line
 * says that audio is never kept, and names the one thing a reader could not
 * guess: what a browser asks, or what is missing on headphones. The words
 * live in `features/meetings/disclosure.ts`, where tests read them.
 */
function AudioRow() {
  const capture = useMeetingsSnapshot().capture;
  const [reading, setReading] = useState(false);
  const both = capture.systemAudio;
  // A browser records both sides only when the share prompt is answered a certain way, so it has words to read too.
  const words = !both ? MIC_ONLY_LINE : capture.systemAudioNeedsPicker ? CALL_AUDIO_PICKER_SENTENCE : null;
  return (
    <>
      <SettingsRow
        icon="device"
        title="Call audio"
        value={both ? "Both sides · never kept" : "Your side only · never kept"}
        control={
          words === null ? null : (
            <RowButton label={reading ? "Close" : "How"} expanded={reading} accessibilityLabel={reading ? "Close how to record both sides" : "How to record both sides"} onPress={() => setReading(!reading)} testID="meetings-audio-how" />
          )
        }
      />
      {reading && words !== null ? (
        <RowDetail>
          <RowNote testID={both ? "meetings-call-audio" : "meetings-mic-only"}>{words}</RowNote>
        </RowDetail>
      ) : null}
      {both && capture.systemAudioNeedsPicker ? <BrowserCallAudio /> : null}
    </>
  );
}

/**
 * Whether this browser has stopped being asked for the call's audio.
 *
 * After `STOP_ASKING_AFTER` shares in a row with no sound, meetings here start
 * with the microphone only (`callAudioMemory`, board m4, 2026-10-17). This is
 * the one place that state is visible with no meeting running, and Try again
 * puts the picker back for the next meeting. Nothing when the browser is fine.
 */
export function BrowserCallAudio() {
  const [memory, setMemory] = useState(readCallAudioMemory);
  useEffect(() => onCallAudioMemory(() => setMemory(readCallAudioMemory())), []);
  if (!callAudioGivenUp(memory)) return null;

  const browser = browserName();
  const times = STOP_ASKING_AFTER === 2 ? "two" : String(STOP_ASKING_AFTER);
  return (
    <>
      <SettingsRow
        icon="bug"
        title={`Call audio isn't working in ${browser === "This browser" ? "this browser" : browser}`}
        value={`The last ${times} meetings recorded only your voice`}
        wrap
        testID="meetings-call-audio-given-up"
        control={<RowButton label="Try again" onPress={askForCallAudioAgain} testID="meetings-call-audio-try-again" />}
      />
      <SettingsRow
        icon="device"
        title="Mac app"
        value="Records both sides, no prompt"
        control={<RowButton label="Get" accessibilityLabel="Get the Mac app" onPress={() => void Linking.openURL(MAC_APP_URL).catch(() => {})} testID="meetings-call-audio-mac-app" />}
      />
    </>
  );
}
