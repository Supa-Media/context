# Telling a group's guest they can text Tex on their own (2026-12-24)

Some people first use Tex in a friend's group chat and never learn they can have a chat of their own. Tex may add one short line, once, to the end of its answer to somebody there who has no account. Decided by the owner's team on 2026-12-24, off until its launch checks pass.

## What the control plane does

- **It answers one yes or no with the group turn, `ownChatLine`, and stores nothing for it.** No field, table, index, route or audit detail. Whether the person was already told is Tex's to know, not the control plane's.
- **Yes needs all of these:** the sender's number has no account here, their own text started the turn (never a routine, a hello, or a job reporting back, even a job they asked for), the turn minted its grant on the chat's own home, and the switch is on for the chat's sponsor.
- **A chat answered from a workspace never gets a yes.** Only a chat answered from its own home (`chat-homes.md`) records a guest as a guest.
- **The switch is asked of the sponsor the turn works out,** not the one saved on the chat's row. On a guest's first ever turn the row has none yet.
- **The switch is off for everyone** (`lib/ownChatLine.ts`). It is not a feature flag yet, because a flag lasts at most seven days and the line can't launch until its checks pass. At launch the function's body becomes the flag; after the flag ends, turning the line off takes a code change.

**What a simplification would cost:** asking the switch of the sender finds nobody, since they have no account. Asking it of the saved sponsor misses the first turn. Dropping the routine check tells somebody about Tex on a message they did not send.

Tests: `apps/convex/__tests__/ownChatLine.test.ts` fails if any of these is reversed.
