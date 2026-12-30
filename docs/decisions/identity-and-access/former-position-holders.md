# A former position holder keeps nothing the position gave

*Decided by Dev2, 2026-12-16*, as the access piece of the Organization and
Authority shared core (SUPA-228, Step 0). Proposed and self-reviewed by the
project's owner, approved by Dev2.

**The rule.** A position gives its holder three things, and all three are read
from the position notes on every call (`workspaceStore/orgChart.js`;
[org-chart-is-the-notes](./org-chart-is-the-notes.md)), never copied to the
holder:

1. **Its mail.** Asks addressed to `role:<position>` and the position's mail
   history (`workspaceStore/positionMail.js`, `positionAsks` and
   `positionHistory`), served only to the bot the chart names now.
2. **Its signature.** A vote for the position is signed only by the grant bound
   to the actor the chart names now (`approvals/decisionSigner.js`).
3. **What it signs for others.** An Acts for link works only while both ends are
   held (`organization/positionGraph.js`, `actsFor`); an assistant's named powers
   ride on that link.

So when a position note is saved with someone else in the position, or nobody,
the former holder is refused all three on its next call. Nothing is revoked,
because nothing was handed out: there is no per-holder grant to forget.

**What `canSee` means after this.** Holding a position never adds a name to a
session. A note is reached through the session's own names and the rows, as
before (`privacy/engine.js`, `canSee`), so leaving a position takes no note
reach away and leaves none behind. A row cannot be shared with a position: a
row that says `@pos-7` names the account or group called that, if one exists,
and never whoever holds the position. If a later decision lets a row name
a position, that name must be derived from the live chart on each call, the
same way, and take a form no username or group can hold.

**What the former holder keeps.** Their own workspace membership, role and
grants: membership is removed on its own, by an owner, never by the chart. So a
former holder who stays a member still reads the workspace's `team` notes, like
any member. What they wrote stays, and the audit and history keep who acted and
as which position. In-flight decisions are not a gap: a vote is checked against
who holds the seat now, so the new holder acts on them and the former one cannot.

**What a simplification would cost.** Copying a position's reach onto its
holder (a grant, a group, a row token) makes leaving a position a revocation
that can be missed: a former holder would keep signing or reading until
someone remembers to take it back. Caching the holder for a session does the
same for the length of the cache.

**Tests.** `apps/mcp/test/formerPositionHolder.test.mjs` proves, with invented
people, that the former holder's vote is refused and the new holder's accepted,
that an Acts for link from a vacant position authorizes nothing, and that a
former holder's names open neither a note shared with the new holder nor a
private one. `apps/mcp/test/positionMail.test.mjs` proves the same for the
position's mail queue and history across a change of holder. Breaking the
actor check in `decisionSigner.js` or `positionGraph.js` fails the new test.

No flag: this records and tests what the code already does, and changes no
behaviour. The shared core ships unflagged (Dev2, 2026-12-16), so this rule
holds in production as soon as each later slice merges, and those slices keep
this test green.
