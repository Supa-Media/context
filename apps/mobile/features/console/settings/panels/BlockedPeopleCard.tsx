import { useConvexAuth, useMutation } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { personLabel } from "../../../report/model";
import { RowButton, SettingsGroup, SettingsRow } from "../rows/SettingsRow";
import { useQueryWhileSignedIn } from "../../useQueryWhileSignedIn";

/**
 * The people this person blocked, each with Unblock.
 *
 * Blocking happens where somebody reached you — "Report or block" on a
 * @shared note or an invitation — so this card only ever lists people who
 * did, and is drawn only when there is somebody on it. Unblocking brings
 * their shares and invitations back; nothing was deleted while they were
 * blocked. See `apps/convex/functions/blocks.ts`.
 *
 * Reads Convex directly, like `MachinesCard`: a block list belongs to the
 * signed-in person, and `"skip"` while signed out keeps the landing page's
 * copy of this overlay from asking.
 */
export function BlockedPeopleCard() {
  const { isAuthenticated } = useConvexAuth();
  const people = useQueryWhileSignedIn(api.functions.blocks.listBlockedPeople, isAuthenticated ? {} : "skip");
  const unblock = useMutation(api.functions.blocks.unblockPerson);

  if (people === undefined || people.length === 0) return null;

  return (
    <SettingsGroup title="Blocked people">
      {people.map((person) => {
        const label = personLabel(person);
        return (
          <SettingsRow
            key={person.userId}
            icon="person"
            title={label}
            value={person.name !== null && person.handle !== null ? person.name : null}
            control={
              <RowButton
                label="Unblock"
                accessibilityLabel={`Unblock ${label}`}
                onPress={() => {
                  void unblock({ userId: person.userId }).catch(() => undefined);
                }}
                testID={`unblock-${person.userId}`}
              />
            }
          />
        );
      })}
    </SettingsGroup>
  );
}
