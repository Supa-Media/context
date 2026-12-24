import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { useArming } from "../../useArming";
import { RowButton, SettingsGroup, SettingsRow } from "../rows/SettingsRow";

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
 * throws during render rather than answering an empty list.
 */
export function MachinesCard() {
  const { isAuthenticated } = useConvexAuth();
  const machines = useQuery(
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
        <SettingsRow
          key={machine.grantId}
          icon="device"
          title={machine.name}
          value={`${captureLine(machine.tier)} · ${formatApprovedAt(machine.approvedAt)}`}
          control={
            <RevokeMachine
              name={machine.name}
              onRevoke={() => {
                void revoke({ grantId: machine.grantId });
              }}
              testID={`revoke-machine-${machine.grantId}`}
            />
          }
        />
      ))}
    </SettingsGroup>
  );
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
function RevokeMachine({
  name,
  onRevoke,
  testID,
}: {
  name: string;
  onRevoke: () => void;
  testID: string;
}) {
  const armed = useArming(onRevoke);
  return (
    <RowButton
      label={armed.stage === "armed" ? "Confirm" : "Remove"}
      confirm={armed.stage === "armed"}
      accessibilityLabel={armed.stage === "armed" ? `Confirm: remove ${name}'s access` : `Remove ${name}'s access`}
      onPress={armed.press}
      testID={testID}
    />
  );
}
