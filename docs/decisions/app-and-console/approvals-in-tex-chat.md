# App and console: approvals are answered in the chat with Tex

## Approvals are cards in the Tex chat, and there is no Approvals tab (2026-11-19)

Decided by the owner, 2026-11-19: *"no approvals tab, just make the approvals
happen right inside the message box"*. What the egress gate holds for a
person's yes (an AI client's held call, a vault key's first use, a card at a
checkout) is drawn as a card in the right panel's Tex chat, placed in the
conversation at the moment it was asked, with Approve and Decline (and "Yes,
from now on" for a key's first use). Tex's own asks on its texts are drawn as
the same kind of card under the text that asked. A press goes to the same
backend as before (`POST /approvals`, or the 👍/👎 answer on Tex's text), and the
card shows Approved or Declined without a reload. The Tex tab carries the count
of what is waiting, so somebody on the Meetings tab still sees it.

The Approvals tab, which appeared only when something was waiting or the list
failed, is gone with `ApprovalsPanel`.

**The listing asks only the person's own memberships.** The pinned context
(`@context-lc`) is reach, not membership, and the control plane refuses a
console grant for it by design. Listing it made every account that is not a
member of it see "I could not reach your context" with nothing waiting
(google-review account, 2026-11-19), and because a failed listing was the only
thing that made the old tab appear, the error was all the tab ever showed them.
`features/approvals/scope.ts` leaves it out.

**What a simplification of this would cost.** Putting a second approvals
surface back beside the chat splits one decision across two places again.
`asideTabs.test.ts` fails if an `approvals` tab returns,
`texApprovalCard.test.ts` if a card stops calling the backend or showing its
outcome, and `approvalsScope.test.ts` and `approvalsHook.test.ts` if the pinned
context is asked again.

## Agent Mail asks only about the workspace it shows (SUPA-292, 2026-12-23)

Each workspace needs an access token of its own, and a person may mint 100 an hour. One load of Agent Mail took one for
every workspace the person is in and two more, so a few reloads used the hour up and the page said mail didn't load.
"agent mail is only in 1 workspace at a time" (Seyi, 2026-12-22 10:00 PM ET). While Agent Mail is open:

- the other workspaces' approvals are listed only once the Tex chat is opened (`useApprovals` `othersOnOpen`). The cost:
  Tex's waiting mark does not know of an approval held in another workspace, the person's own included, until then.
  Everywhere else they are all listed at once, as before;
- the panel's Tex chat, which is the person's own workspace's, loads when it is opened rather than ahead (`warmTex`);
- the @shared row's mark is not read, because the menu it is drawn in is not on the page.

And everywhere, the console's first selection is the workspace the address names (`openSlug`), not the person's own for
one commit before it. `openedWorkspace.test.ts` holds that.

Everything else on the page shares the shown workspace's one token: the sidebar's agent marks no longer mint their own,
a live socket never asks for a new token unless the gateway refused the one it holds, and a renewed sign-in token no
longer drops the grants held. `apps/mobile/__tests__/agentMail/oneToken.test.ts` counts them.

**After the limit is reached** the app stops asking until it ends. The refusal says how long (`retryAfterMs`); the
app's grant cache keeps that time for every workspace, because the limit is the person's, and refuses at once without
calling. Agent Mail's live socket comes back when the limit ends and the page reads everything again, so nobody has to
reload. A grant already held keeps working meanwhile. Held by `consoleGrantCache.test.ts` ("the hourly limit") and
`agentMail/live.test.ts`.
