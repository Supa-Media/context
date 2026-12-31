/** What else can be done on a meeting's page. Discard is the one thing that destroys a recording, so it asks first. */
import { useState } from "react";
import { Button, Dialog, DialogActions, Icon, MoreMenu, Text, useColors, type MenuItem } from "@context/sdk/screens";
import type { MeetingsApp, MeetingView } from "../src/contract";
import { isRunning } from "./logic/pageWords";

type Act = "finish" | "copy" | "discard";

export interface PageActionsProps {
  readonly app: MeetingsApp;
  readonly meeting: MeetingView;
  readonly wide: boolean;
  readonly onCopy: () => void;
  /** It was discarded, and nothing of it is left here. */
  readonly onGone: () => void;
}

export function PageActions({ app, meeting, wide, onCopy, onGone }: PageActionsProps) {
  const { text } = useColors();
  const [asking, setAsking] = useState(false);
  const live = isRunning(meeting);
  const going = meeting.phase === "discarding";
  const typed = meeting.typedOnly;
  const items: MenuItem<Act>[] = [
    // On a phone the bar at the page's foot has End for them.
    ...(live && typed && wide ? [{ id: "finish" as const, label: "Finish notes", testID: "meeting-finish-notes" }] : []),
    ...(going ? [] : [{ id: "copy" as const, label: "Copy text", leading: <Icon name="copy" size={20} color={text} />, testID: "meeting-copy" }]),
    ...(live || going ? [{ id: "discard" as const, label: typed ? "Discard notes" : "Discard recording", leading: <Icon name="trash" size={20} color={text} />, separatorBefore: !going, testID: "meeting-discard" }] : []),
  ];
  const discard = async () => {
    setAsking(false);
    const done = await app.actions.discard(meeting.id);
    if (done.ok && app.state.meeting(meeting.id) === null) onGone();
  };
  const choose = (id: Act) => {
    if (id === "finish") void app.actions.end();
    else if (id === "copy") onCopy();
    else setAsking(true);
  };
  return (
    <>
      <MoreMenu items={items} label="Meeting actions" touch={!wide} onSelect={choose} testID="meeting-actions" />
      {!asking ? null : (
        <Dialog title={typed ? "Discard these notes?" : "Discard this recording?"} onClose={() => setAsking(false)} testID="meeting-discard-ask">
          <Text variant="rowSub">{typed ? "The typed notes will be deleted. This cannot be undone." : "The recording, the transcript and what you typed will be deleted. This cannot be undone."}</Text>
          <DialogActions>
            <Button kind="quiet" label="Cancel" onPress={() => setAsking(false)} testID="meeting-discard-no" />
            <Button kind="primary" tone="danger" label="Discard" onPress={() => void discard()} testID="meeting-discard-yes" />
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}
