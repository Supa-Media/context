import { RowButton, RowProblem, SettingsRow } from "../settings/rows/SettingsRow";
import type { ConsoleClient } from "../types";
import { REMOVAL_FAILED, REMOVING, useRemoval } from "./useRemoval";

/**
 * One connected AI app, and whose it is.
 *
 * A row that is not yours says so. Only a context's `owner` is shown anybody
 * else's grants at all — `functions/grants.listGrants` narrowed to that after
 * somebody invited into a personal workspace found the owner's clients in their
 * own Settings — and what is left is the other half of the same confusion: in
 * a shared context the owner's list holds their colleagues' apps too, under
 * a heading that says every app *you* add appears below, on a card under
 * *your* address. Unmarked, a colleague's Claude is indistinguishable from
 * one of your own, and Remove beside it is a button that disconnects somebody
 * else's laptop without saying so.
 *
 * It does not name the person. `listGrants` returns a `userId` and no more, and
 * resolving it here would put "who uses which AI app" on a row that only
 * has to answer "is this mine".
 *
 * Its own module rather than an export of `panes/ConnectionsPane`: the
 * settings overlay renders it too, and a settings file reaching into a pane
 * for a shared row is a layering inversion that only held while there was one
 * caller.
 */
export function ClientRow({ client }: { client: ConsoleClient }) {
  /*
    Two presses, and the second expires: an app that loses access has to be
    connected again from scratch, and the button sits in a list of look-alike
    rows where a mis-tap is easy.
  */
  const { armed, removing, failed } = useRemoval(async () => await client.revoke?.(), client.removal);
  const confirming = armed.stage === "armed";
  const detail = removing ? REMOVING : client.detail;
  const whose = client.mine ? `${client.name}'s access to ${client.context}` : `another member's ${client.name} access to ${client.context}`;
  return (
    <>
      <SettingsRow
        nested
        title={client.context}
        value={client.mine ? detail : `Another member's · ${detail}`}
        /*
          Present in the demo but disabled: the mockup shows it on every row, and
          hiding it there would misrepresent the design, but a demo console must
          never offer a button that pretends to act.
        */
        control={
          <RowButton
            label={confirming ? "Confirm" : "Remove"}
            confirm={confirming}
            accessibilityLabel={confirming ? `Confirm: remove ${whose}` : `Remove ${whose}`}
            disabled={client.revoke === undefined}
            onPress={armed.press}
          />
        }
      />
      {failed ? <RowProblem testID={`client-problem-${client.id}`}>{REMOVAL_FAILED}</RowProblem> : null}
    </>
  );
}
