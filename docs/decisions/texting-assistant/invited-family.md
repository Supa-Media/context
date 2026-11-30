# A family chat counts invited numbers as members (2026-10-27)

The owner runs a business with their family, and the family talks in one iMessage group. They wanted Tex in that chat working on the business's shared workspace. Their parents and brother "wouldn't know how to accept an invitation", and guest mode gave the chat only a corner of the workspace. The owner asked for a way to say that people are invited even before they accept, so the chat can work within the workspace and edit things. Decided by the owner on 2026-10-27.

## How it works

- **A phone number is an invitee.** Beside `@name` and email, an invitation may be addressed to an E.164 number. A number with no country code is read as a US one. It resolves only on the way in: to the account the number is linked to by a texted code, or to the one account that verified it at a phone sign-in. Nothing is mailed or texted for one, it lasts a year rather than a week because there is no link to go stale, and a note is never shared with a number.
- **Only an owner of a shared workspace adds people to a chat,** as editors ("as members" makes them read-only). Anyone else, a personal workspace, or a name nobody has gets one answer.
- **A pending phone invitation counts as membership in the chat.** When every person in the chat is a member of the bound workspace or holds a pending phone invitation there, the chat answers as a chat of members: the whole workspace, named for nobody. One stranger in the chat, and it answers as it would without this.
- **Proving the number is the answer.** Whoever links that number, or sets up an account by texting from it, joins every workspace that invited it. Never an invitation from somebody they blocked.
- **An invitation by name or email from Members counts too** (decided by the owner, 2026-10-29), for somebody whose number is linked, if it is theirs and does not come from somebody they blocked. A guest chat whose people all count leaves guest mode.
- **An invited person can ask for anything and acts as nobody.** Their tag runs on the grant of the owner or editor who bound the chat (who must be in the chat), clamped to the invitation's role and never an owner's tools. A tag with no account is read as a guest's: nothing is held for the binder's yes from that turn, and their yes settles nothing. An email or calendar change goes only as a member here, on that member's own yes.
- **Revocable at once.** The chat's grant records the invitations it counted and resolves only while each is still pending, or accepted by somebody still a member. Revoking one in Members stops the chat's next call.

## Non-negotiable 5

"Every grantee is a person with an account or an email awaiting one." A phone invitation is a grantee awaiting an account by number. The owner decided that is allowed, bounded as an email invitation is: only an owner mints it, it names one workspace and one number, it is listed and revocable in Members, and the chat it counts in must contain nobody else uninvited.

**What a simplification would cost:** letting an editor add everyone opens a workspace to people its owner never chose. Counting an invitation in a personal workspace hands a chat its owner's mail, calendar and vault. Dropping the check that revoked invitations stop counting keeps a revoked number reading until the grant expires. Running an invited person's tag at the binder's role, or reading their yes as the binder's, lets anybody invited send from the owner's Gmail.

Tests: `apps/convex/__tests__/textGroupInvited.test.ts` and `apps/mcp/test/agentGroupInvited.test.mjs` fail if any of these is reversed.
