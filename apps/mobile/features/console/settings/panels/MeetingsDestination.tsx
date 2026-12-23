import { errorWords } from "../../files/browser/errorWords";
import { useMemo, useState } from "react";
import { useConvex, useMutation } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { suggestDestinationFolders } from "@context/communications";
import { FormError, TextField } from "../../../design/components/Input";
import { RowButton, RowButtons, RowDetail, SettingsRow } from "../rows/SettingsRow";
import {
  INBOX_FOLDER,
  canSaveMeetingFolder,
  meetingFolderProblem,
} from "../../../meetings/destination";

/**
 * Where meetings land, as a control rather than a sentence.
 *
 * ## The gap this closes
 *
 * It was the one capture destination a person could not change. A Google
 * account carries an editable folder per service and forwarded mail carries a
 * target folder; a meeting carried `INBOX_FOLDER` — a constant — interpolated
 * into a paragraph on this panel, with no control beside it and no setter
 * anywhere in the codebase. Somebody who files meetings under
 * `2-areas/meetings` had to move every note by hand, forever.
 *
 * ## What it does not change, and must not
 *
 * **The destination is still asked for every time, before the microphone
 * opens.** `features/meetings/destination.ts` argues that at length and this
 * changes none of it: the first offer is always the person's own workspace, the
 * page they are standing on is offered second with its audience named, and no
 * setting answers the question silently. What this names is the folder the
 * *first offer points at*.
 *
 * That distinction is the whole reason the setting did not exist — the panel's
 * docstring defended the absence with the "asked every time" rule, which is
 * about a different question. So the second row below states the part that is
 * not configurable, rather than leaving a reader to infer it from silence.
 *
 * ## Absent rather than disabled
 *
 * The control needs `setMeetingsFolder`, which is owner-only and personal-only
 * on the backend. A member, a shared workspace, and the landing page's console
 * — which has no Convex client at all — are each shown the folder and no way to
 * change it, rather than a button whose only outcome is a permission error.
 */
export function MeetingsDestination({
  workspaceId,
  kind,
  role,
  folder,
  folders,
}: {
  workspaceId: string | null;
  /** `personal` | `shared`. Only a personal workspace reads this setting. */
  kind: string;
  role: string | undefined;
  /** The stored folder, or `undefined` for a context that has never chosen. */
  folder: string | undefined;
  /** Folders the console has loaded, offered as completions. */
  folders: readonly string[];
}) {
  /*
    `useConvex` answers `undefined` rather than throwing where there is no
    provider — the landing page's copy of this console, and the render
    harnesses. `useMutation` is only reached through `MeetingsDestinationLive`,
    which is not rendered in that case: a conditional *component*, never a
    conditional hook. Same shape as `PremiumPanel`.
  */
  const client = useConvex();
  const stored = folder ?? INBOX_FOLDER;
  const canChange =
    client !== undefined && workspaceId !== null && kind === "personal" && role === "owner";

  return canChange ? (
    <MeetingsDestinationLive workspaceId={workspaceId as Id<"workspaces">} stored={stored} folders={folders} />
  ) : (
    <SettingsRow icon="folder" title="Save to" value={kind === "shared" ? "Set in your personal workspace" : stored} />
  );
}

/** The half that mutates. Rendered only where there is a client to do it. */
function MeetingsDestinationLive({
  workspaceId,
  stored,
  folders,
}: {
  workspaceId: Id<"workspaces">;
  stored: string;
  folders: readonly string[];
}) {
  const setFolder = useMutation(api.functions.workspaces.setMeetingsFolder);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(stored);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const problem = meetingFolderProblem(draft);
  const canSave = canSaveMeetingFolder(draft, stored);
  const suggestions = useMemo(
    () => suggestDestinationFolders(draft, folders),
    [draft, folders],
  );

  const open = () => {
    setDraft(stored);
    setFailure(null);
    setEditing(true);
  };

  const save = () => {
    setSaving(true);
    setFailure(null);
    void setFolder({ workspaceId, folder: draft })
      .then(() => setEditing(false))
      .catch((reason: unknown) =>
        /*
          The control plane's own sentence. `setMeetingsFolder` refuses with a
          message written to be shown — a folder the gateway will not file
          into, or a workspace that is not their own — and replacing it with
          "try again" would hide the only thing that says what to fix.
        */
        setFailure(errorWords(reason, "That folder did not save.")),
      )
      .finally(() => setSaving(false));
  };

  const close = () => {
    setDraft(stored);
    setFailure(null);
    setEditing(false);
  };

  return (
    <>
      <SettingsRow
        icon="folder"
        title="Save to"
        value={stored}
        control={
          editing ? null : <RowButton label="Change" accessibilityLabel="Change the folder meetings are offered first" onPress={open} testID="meetings-folder-edit" />
        }
      />
      {editing ? (
        <RowDetail>
          <TextField
            label="Folder"
            value={draft}
            onChangeText={(value) => {
              setDraft(value);
              setFailure(null);
            }}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={INBOX_FOLDER}
            error={problem ?? undefined}
            testID="meetings-folder-input"
          />
          {suggestions.length === 0 ? null : (
            <RowButtons>
              {suggestions.map((suggestion) => (
                <RowButton
                  key={suggestion}
                  label={suggestion}
                  accessibilityLabel={`Use ${suggestion}`}
                  onPress={() => setDraft(suggestion)}
                  testID={`meetings-folder-suggest-${suggestion}`}
                />
              ))}
            </RowButtons>
          )}
          <RowButtons stack>
            <RowButton label={saving ? "Saving" : "Save"} disabled={!canSave || saving} onPress={save} testID="meetings-folder-save" />
            <RowButton label="Cancel" disabled={saving} onPress={close} testID="meetings-folder-cancel" />
            {/* Back to the default, and only where it would do something. */}
            {stored === INBOX_FOLDER ? null : (
              <RowButton
                label="Use the default"
                disabled={saving}
                accessibilityLabel={`Go back to ${INBOX_FOLDER}`}
                onPress={() => setDraft(INBOX_FOLDER)}
                testID="meetings-folder-default"
              />
            )}
          </RowButtons>
        </RowDetail>
      ) : null}
      {failure === null ? null : <FormError headline="That folder did not save" next={failure} />}
    </>
  );
}
