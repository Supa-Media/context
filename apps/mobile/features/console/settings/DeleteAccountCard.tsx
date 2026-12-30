import { useState } from "react";
import { RowButton, RowButtons, RowDetail, RowNote, RowProblem, SettingsRow } from "./rows/SettingsRow";

/** The three buttons under the warning are one size, the width of the longest label. */
const ONE_WIDTH = { minWidth: 128 };

/**
 * Delete account, the last row on Profile: Delete opens what it will do, and
 * the solid red button there does it (the settings board, approved by the
 * owner, 2026-12-22). Two presses in two places, so the second is never blind
 * and a double press cannot delete anything.
 *
 * What it says before the second press:
 *
 *  - **Every context you solely own is destroyed, even where editors and
 *    members remain.** `account.ts` states that edge deliberately ("an
 *    ownerless context has nobody who can rebind storage or revoke a grant,
 *    which is not a state to leave anybody in"), so somebody you invited loses
 *    access.
 *  - **Notes in storage we run are erased** (decided by the owner,
 *    2026-10-15): nobody could reach them once the account is gone. The
 *    workspaces this applies to are named, each with its download (or a way
 *    to open it and download).
 *  - **Notes in a bucket of your own stay there.** They are not ours to
 *    delete.
 *  - **Your name is released**, and somebody else can claim it.
 */
/** A workspace this deletion erases: on storage we run, owned by nobody else. */
export interface ErasedWorkspace {
  id: string;
  slug: string;
  /** The one open now, whose download is a button here. */
  current: boolean;
}

export function DeleteAccountCard({
  deleteAccount,
  erased = [],
  onDownload,
  onOpen,
}: {
  deleteAccount: () => Promise<void>;
  /** Workspaces whose notes this erases; empty while loading or when none. */
  erased?: readonly ErasedWorkspace[];
  /** Download everything in the workspace open now. Absent where there is none. */
  onDownload?: () => void;
  /** Open another workspace, so its download is one press away. */
  onOpen?: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  const here = erased.find((workspace) => workspace.current);
  const others = erased.filter((workspace) => !workspace.current);
  const run = () => {
    if (working) return;
    setWorking(true);
    setFailed(false);
    void deleteAccount()
      .catch(() => setFailed(true))
      .finally(() => setWorking(false));
  };
  return (
    <>
      <SettingsRow
        icon="trash"
        title="Delete account"
        value="Can't be undone"
        control={open ? null : <RowButton tone="danger" label="Delete" accessibilityLabel="Delete account" onPress={() => setOpen(true)} testID="delete-account-open" />}
      />
      {open ? (
        <RowDetail testID="delete-account-explanation">
          <RowNote>
            This erases your account, your personal workspace and any workspace only you own, with every note in them.
            Check that your download includes the images from your notes. Save other attachments separately. People you invited to
            those lose access. Notes in a bucket of your own stay there, and your name is free for somebody else to
            claim. Anything on this device that hasn't been sent or saved is deleted too.
          </RowNote>
          {others.map((workspace) => (
            <SettingsRow
              key={workspace.id}
              title={`@${workspace.slug}`}
              value="Erased too"
              control={
                onOpen === undefined ? null : (
                  <RowButton
                    label="Open"
                    accessibilityLabel={`Open @${workspace.slug} to download its notes`}
                    onPress={() => onOpen(workspace.id)}
                    testID={`delete-account-open-${workspace.slug}`}
                  />
                )
              }
            />
          ))}
          <RowButtons stack>
            <RowButton style={ONE_WIDTH} confirm label={working ? "Deleting" : "Delete account"} disabled={working} onPress={run} testID="delete-account" />
            <RowButton style={ONE_WIDTH} label="Cancel" disabled={working} onPress={() => setOpen(false)} testID="delete-account-cancel" />
            {onDownload === undefined ? null : (
              <RowButton
                style={ONE_WIDTH}
                label={here === undefined || others.length === 0 ? "Download a copy" : `Download @${here.slug}`}
                accessibilityLabel={here === undefined ? "Download a copy" : `Download every note in @${here.slug}, as a .zip`}
                onPress={onDownload}
                testID="delete-account-download"
              />
            )}
          </RowButtons>
          {failed ? <RowProblem>That didn't work. Nothing was deleted. Try again.</RowProblem> : null}
        </RowDetail>
      ) : null}
    </>
  );
}
