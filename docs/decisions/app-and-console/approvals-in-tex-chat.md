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

- the other workspaces' approvals are read on the shown one's token, as on every page (next section). Before that they
  waited until the Tex chat was opened;
- the panel's Tex chat, which is the person's own workspace's, loads when it is opened rather than ahead (`warmTex`).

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

## Every page lists every workspace's approvals on one token (2026-12-23)

"how the heck are we hitting this so much" (Seyi, 2026-12-23 6:51 AM ET), of the hundred tokens an hour. The fix above
was Agent Mail's alone: every other page still listed the approvals with a token for each workspace the person is in,
seven to nine a page, and took them all again when an open tab came back after their hour. Now the app names the others in one request, `GET /approvals?also=<workspaceId>` once for each, and the gateway
reads them on the shown workspace's token:

- only workspaces the session reaches are opened, through the clamp a tool call's `context` goes through, and only what
  waits for this person is listed; any other id reads as one that did not answer;
- each has four seconds, then reads as unanswered, and holds none of the others up;
- a yes or no still goes to the workspace that holds the approval, on a token of its own, minted when it is pressed.

**What a simplification of this would cost.** A token for each workspace puts a person with seven of them over the
limit in about a dozen pages, and past it their pages have nothing to ask the gateway with. `approvalsHook.test.ts` counts
the tokens; `apps/mcp/test/ownPrompts.test.mjs` holds who can read what.

## Permission prompts are in Agent Mail's Asks too (SUPA-292, 2026-12-23)

Asks holds "everything waiting on you" (Seyi agreed, 2026-12-22 11:10 PM ET), so what an AI may not do without the
person's yes is listed there, first under "Waiting on you", and counted. It is a second place to see one, not a second
way to answer:

- an AI client's held call opens beside the list as the Tex chat's own card, and a press is the same `POST /approvals`
  to the workspace that holds it. What Tex asked in the person's chat opens that chat, where its yes is given; the
  gateway still refuses it here (`askedByText`);
- **it lists the shown workspace's and no other's**, as everything in Agent Mail does (Dev, 2026-12-23: "The agent mail
  view is supposed to be scoped to just the workspace we are in"). This reverses its first hours, when the person's own
  were listed in every workspace, marked "Personal". Those are in Asks in their own workspace, with what Tex asked in
  their chat, and the Tex chat shows them from any workspace (Dev, the same day: "Its fine for Tex to show personal
  asks"), so its tile still has a dot for them;
- `GET /approvals?own=1` reads the person's own on the shown workspace's token, for that dot and the Tex chat, so the
  page still mints one. That read is given four seconds, and `own: null` when it does not answer: Asks never waits on
  it, and says nothing of it in another workspace;
- **prompts are joined on the page and are no part of the mail's asks read.** So no bot, rule or teammate reads one or
  the count, `closeAsks` cannot reach one, and nothing of them is written to the shown workspace or the saved copy;
- one that ran out, or was answered elsewhere, leaves the list and the count.
- a change to the person's list of workspaces never starts the approvals over (`useApprovals`, its `scope`). A yes to
  making a workspace adds it to that list before the gateway answers, and starting over lost the answer, so the card
  said "No longer waiting" to somebody who had just said yes.

**What a simplification of this would cost.** Putting them in the gateway's asks (`mailRows/asks.js`) hands every
assistant that reads its asks what the person is being asked to allow, and how often. Answering Tex's asks here would
settle one its chat still shows as waiting. `apps/mcp/test/ownPrompts.test.mjs` holds who can read them and that an own
workspace that hangs holds nothing up; `apps/mobile/__tests__/agentMail/prompts.test.ts` the page, and
`approvalsHook.test.ts` which workspace a yes goes to.
