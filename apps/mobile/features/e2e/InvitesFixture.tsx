import { InviteListBody } from "../invite/InviteListScreen";
import { InvitePage } from "../invite/InviteScreen";
import type { PendingInvitation } from "../invite/invite";

/**
 * `/invite` with three invitations waiting, on invented workspaces: each one
 * is the shared `Card`, a group of facts on the page, for screenshots of the
 * card against the mock. The same `InviteListBody` the real screen draws.
 */
const NOW = Date.UTC(2026, 11, 10, 2, 0);
const HOUR = 3_600_000;

function invite(slug: string, displayName: string, role: string, by: string, hoursAgo: number): PendingInvitation {
  return {
    token: `fixture-${slug}`,
    workspaceId: `ws_${slug}`,
    slug,
    displayName,
    role,
    invitedBy: `user_${by}`,
    invitedByHandle: by,
    createdAt: NOW - hoursAgo * HOUR,
    expiresAt: NOW + (168 - hoursAgo) * HOUR,
  };
}

const INVITATIONS: PendingInvitation[] = [
  invite("harbor-studio", "Harbor Studio", "editor", "mara", 2),
  invite("north-garden", "North Garden", "member", "theo", 26),
  invite("field-notes", "Field Notes", "editor", "ada", 71),
];

export function InvitesFixture() {
  return (
    <InvitePage testID="invites-fixture">
      <InviteListBody
        view={{ kind: "list", invitations: INVITATIONS, busy: null }}
        now={NOW}
        onDecide={() => {}}
        onLeaveForConsole={() => {}}
        onLeaveForWelcome={() => {}}
      />
    </InvitePage>
  );
}
