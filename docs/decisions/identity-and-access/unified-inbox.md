# One inbox lists every obligation, and a person and an agent read it the same way

*Decided by Dev2, 2026-12-16*, for SUPA-226 (Unified agent inbox) on the
Organization and Authority shared core (SUPA-228): "I don't see a unified
mailbox", and "anything should be able to be done through the MCP". Built and
self-reviewed by the project's owner.

**The rule.** What a person or a bot owes is one list, read from the Step 0
obligations (`workspaceStore/obligations.js`) whatever opened them: role mail,
a tag in a doc or comment, or a position review (`workspaceStore/owedList.js`).

- **Yours** is every open obligation owed by or handled by the caller (a
  person's account, or the bots a bound connection acts as), and every one owed
  by a position the caller holds in the org chart (the position notes). One an Executive
  assistant handles for the person is still theirs, and says who handles it and
  under which power.
- **Your team** is what the positions under the caller's own owe, read down the
  chart's parent links. It is shown, never claimed.
- **Working or waiting** is the claim from #868: working while someone's claim
  is live, waiting otherwise; overdue once past its due time. Overdue rows come
  first, then waiting, then working.
- **On it** (`claim`) marks one of the caller's own open obligations as being
  worked on. It clears nothing and wakes nobody; only a receipt ends one.
- **Clearance.** A row whose note the caller cannot open is left out and
  counted nowhere, and a claim on it answers as if it did not exist.
- **No account ids, no words.** An obligation's own id names its debtor, so the
  list hands out `ob-<rowid>` handles instead; another person is named by their
  position's title. No message's words leave the object.

**One path for both.** The app's Owed tab in Agent Mail calls
`project_authority { action: "owed" | "claim" }` through
`/files/project-authority`, the same action an agent calls over MCP (and
ChatGPT as `read_owed` and `claim_owed`). There is no app-only route.

**What a simplification would cost.** Listing by mailbox instead of by
obligation loses comments and reviews again. Letting a team row be claimed lets
a manager mark a report's work as theirs. Returning obligation ids leaks
account ids. `apps/mcp/test/owedInbox.test.mjs` fails on each.
