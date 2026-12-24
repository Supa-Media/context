import { useState } from "react";
import { FormError, TextField } from "../../design/components/Input";
import {
  deletionConfirmed,
  describeDeleteWorkspaceFailure,
  type KeyExportFailure,
  type WorkspaceDeletion,
} from "../advanced/advanced";
import { RowButton, RowButtons, RowDetail, RowNote, SettingsGroup, SettingsRow } from "./rows/SettingsRow";

/**
 * Giving a workspace's name back.
 *
 * ## What this is the other half of
 *
 * A workspace claims its handle out of the global namespace at step 1 of its
 * creation flow — before a bucket, before a member, before anything — and
 * counts against the ten an account may own from that moment. Until this card
 * existed the only thing that released either was deleting the whole account,
 * so a workspace somebody named and never finished was a reservation nobody
 * could cancel. The creation flow's "nothing here expires" was true and read
 * as reassurance; this is what makes it one.
 *
 * ## Why a typed name rather than two presses
 *
 * `DeleteAccountCard` is armed by pressing twice, and that is right there:
 * there is exactly one account and the button is unambiguous. A person can
 * have ten workspaces open in as many tabs, all reached by the same settings
 * section, and "the one I was looking at" is not a guard. So the confirmation
 * is the name itself — and it is checked again on the server, which is what
 * actually enforces it (`account.deleteWorkspace`); this half is what stops
 * the press being the mistake.
 *
 * ## The sentence that comes first
 *
 * Notes in a bucket the customer owns are not ours to delete and are not
 * touched — that is `disconnectStorage`'s promise, and non-negotiable #1's,
 * applied to a whole workspace. It leads because it is the thing people are
 * afraid of getting wrong, and because a destructive control that does not
 * say what survives is one nobody presses even when they should.
 */
export function DeleteWorkspaceCard({
  deletion,
  people,
}: {
  deletion: WorkspaceDeletion;
  /** How many people are in it, for the body; absent while loading. */
  people?: number;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<KeyExportFailure | null>(null);
  const ready = deletionConfirmed(typed, deletion.slug);
  const who =
    people === undefined || people < 2 ? "Removes it" : `Removes it for all ${people} people`;

  const close = () => {
    setOpen(false);
    setTyped("");
    setFailure(null);
  };
  const run = () => {
    if (!ready || working) return;
    setWorking(true);
    setFailure(null);
    /*
      The typed text goes to the server as typed. It checks the name itself,
      so this hands over what the person wrote rather than the slug it was
      compared against: a client that "helpfully" sent the canonical name
      would be one whose confirmation the server could not actually verify.
    */
    void deletion
      .delete(typed)
      .catch((error: unknown) => setFailure(describeDeleteWorkspaceFailure(error)))
      .finally(() => setWorking(false));
  };

  return (
    <SettingsGroup title="Danger zone" testID="delete-workspace-card">
      <SettingsRow
        icon="trash"
        title="Delete workspace"
        value={deletion.blocked ?? "Can't be undone"}
        wrap={deletion.blocked !== null}
        {...(deletion.blocked === null ? {} : { valueTestID: "delete-workspace-blocked" })}
        control={
          deletion.blocked === null && !open ? (
            <RowButton
              tone="danger"
              label="Delete"
              accessibilityLabel={`Delete the workspace @${deletion.slug}`}
              onPress={() => setOpen(true)}
              testID="delete-workspace-open"
            />
          ) : null
        }
      />
      {deletion.blocked === null && open ? (
        <RowDetail>
          <RowNote>
            {who}, with its members' access, links and history. Notes in the bucket behind @{deletion.slug} stay there:
            they are not ours to delete. The name @{deletion.slug} is free for anybody to claim. This cannot be undone.
          </RowNote>
          <TextField
            label="Type its name to confirm"
            value={typed}
            onChangeText={(value) => {
              setTyped(value);
              setFailure(null);
            }}
            placeholder={deletion.slug}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!working}
            testID="delete-workspace-confirm"
          />
          <RowButtons>
            <RowButton
              confirm
              label={working ? "Deleting" : "Delete workspace"}
              accessibilityLabel={`Delete the workspace @${deletion.slug}`}
              disabled={!ready || working}
              testID="delete-workspace"
              onPress={run}
            />
            <RowButton label="Cancel" disabled={working} onPress={close} />
          </RowButtons>
          {failure === null ? null : <FormError headline={failure.headline} next={failure.next} />}
        </RowDetail>
      ) : null}
    </SettingsGroup>
  );
}
