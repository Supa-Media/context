import { Platform } from "react-native";
import type { MeetingSummary } from "../../../meetings/useMeetingSummary";
import type { FileBrowser } from "../../files/browser";
import type { Presence } from "../../presence/usePresence";
import { castPreviewButton, paceWriter, scenePageReader, scriptWriter, soundStorage, soundsWriter } from "./castPreviewButton";
import { eitherPart } from "../../../meetings/rebuiltViews";
import { RedoSummary as RedoToday } from "./RedoSummary";

const RedoSummary = eitherPart(RedoToday, (views) => views.RedoSummary);

/**
 * The controls only a few notes have, before the faces in `NoteBar`: a meeting's Redo summary, and Preview demo on a
 * note with a cast block in it (web only, where the homepage it opens is; see `castPreview.ts`). The caller draws this
 * only while the editor holds the note on screen, so neither ever acts on another one.
 */
export function NoteBarExtra({
  files,
  path,
  presence,
  summary,
}: {
  files: FileBrowser;
  path: string;
  presence?: Presence;
  summary?: MeetingSummary;
}) {
  return (
    <>
      {summary !== undefined && summary.isMeeting && files.canEdit ? <RedoSummary summary={summary} /> : null}
      {Platform.OS === "web"
        ? castPreviewButton(
            presence?.collaboration?.text ?? files.editor.draft,
            path,
            soundsWriter(files, presence),
            soundStorage(files),
            scenePageReader(files, path),
            paceWriter(files, presence),
            scriptWriter(files, presence),
            presence?.members,
          )
        : null}
    </>
  );
}
