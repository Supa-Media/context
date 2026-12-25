import { useConvexAuth, useMutation } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { REMOVAL_FAILED, REMOVING, useRemoval } from "../../clients/useRemoval";
import { RowButton, RowProblem, SettingsGroup, SettingsRow } from "../rows/SettingsRow";
import { useQueryWhileSignedIn } from "../../useQueryWhileSignedIn";

/**
 * The Macs this person has approved, and the one thing settings can do about
 * one: revoke it.
 *
 * It was "Your devices", a row of its own in the settings index, and before
 * that it was `ThisMachineCard` drawn inside *workspace* settings — a machine
 * belongs to a person, not to whichever context happens to be open.
 * `apps/convex/functions/authorizations.ts`'s `listMyMachines` fixed the
 * scoping; this change takes away the row rather than the control.
 *
 * **The row went; the revoke did not, and that is the point.** A grant here
 * lets a Mac capture into private notes, so the person who has lost that Mac
 * has to be able to cut it off from the phone in their hand — every other
 * revoke in this product is reachable from any client, and this one is not
 * allowed to be the exception (`CLAUDE.md`: never weaken revocability; raise
 * it instead). So it is a card at the foot of Profile, next to signing out,
 * which is where somebody dealing with a lost machine is already looking.
 *
 * This card does not draw `ThisMachineCard` and does not replace it — that
 * component (approve-with-one-click, iMessage import) lives inside the desktop
 * shell's own window under `features/meetings/`. What is here is the list of
 * what has *already* been approved, and `functions/grants.revokeGrant`,
 * unchanged: the id `listMyMachines` returns is the id that mutation takes.
 *
 * Reads Convex directly rather than through `ConsoleData`: a device list is a
 * property of the signed-in person, not of whichever context's data happens to
 * be passed to this overlay. `"skip"` while signed out — the landing page's
 * copy of this overlay has no session, and a query gated on `requireAuthId`
 * throws during render rather than answering an empty list. A session that ends
 * with this card up (Sign out everywhere, two rows above) hides the card:
 * `useQueryWhileSignedIn`.
 */
export function MachinesCard() {
  const { isAuthenticated } = useConvexAuth();
  const machines = useQueryWhileSignedIn(
    api.functions.authorizations.listMyMachines,
    isAuthenticated ? {} : "skip",
  );
  const revoke = useMutation(api.functions.grants.revokeGrant);

  // Nothing while loading, and nothing when there are no Macs: a box reading
  // "none" was not something anybody needed.
  if (machines === undefined || machines.length === 0) return null;

  return (
    <SettingsGroup title="Your Macs">
      {machines.map((machine) => (
        <MachineRow key={machine.grantId} machine={machine} onRevoke={() => revoke({ grantId: machine.grantId })} />
      ))}
    </SettingsGroup>
  );
}

interface Machine {
  grantId: Id<"oauthGrants">;
  name: string;
  approvedAt: number;
  tier: "team" | "private";
  removal?: "removing" | "failing";
}

/** What a tier means to somebody deciding whether to revoke it. */
function captureLine(tier: "team" | "private"): string {
  return tier === "private"
    ? "Saves to private notes"
    : "Saves to team notes only";
}

function formatApprovedAt(approvedAt: number): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(approvedAt));
}

/** Two presses, like Revoke on an AI app: a revoked Mac has to sign in again. */
function MachineRow({ machine, onRevoke }: { machine: Machine; onRevoke: () => Promise<unknown> }) {
  const { armed, removing, failed } = useRemoval(onRevoke, machine.removal);
  const confirming = armed.stage === "armed";
  return (
    <>
      <SettingsRow
        icon="device"
        title={machine.name}
        value={removing ? REMOVING : `${captureLine(machine.tier)} · ${formatApprovedAt(machine.approvedAt)}`}
        control={
          <RowButton
            label={confirming ? "Confirm" : "Remove"}
            confirm={confirming}
            accessibilityLabel={confirming ? `Confirm: remove ${machine.name}'s access` : `Remove ${machine.name}'s access`}
            onPress={armed.press}
            testID={`revoke-machine-${machine.grantId}`}
          />
        }
      />
      {failed ? <RowProblem testID={`machine-problem-${machine.grantId}`}>{REMOVAL_FAILED}</RowProblem> : null}
    </>
  );
}
