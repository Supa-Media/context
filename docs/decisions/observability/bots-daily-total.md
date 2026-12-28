# All the bots share one daily total (2026-12-28)

The owner set $30 a day for all bots together. Each bot already had its own `daily_limit`, and several bots under their
own limits could still add up to any amount.

- **The total is one line of front matter:** `daily_total: 30` in the bots folder's own `about.md`. No line means no total. A
  line that is no amount holds everything, so a typo never lifts it.
  A note that is there and can't be read starts no paid run. A workspace whose notes aren't in its own object yet has no
  total, whatever the line says.
- **Only money that is really paid counts.** A bot whose card bills to a key, a bot that runs on Tex's own models, and an
  answer sent from a lent computer with an environment's saved key. A bot on a sign-in has dollars at list price that nobody
  is charged for, so it is neither counted nor held. A box is judged by its card: a key card on its sign-in fallback
  counts as paid, and one changed in the middle of a run counts by the new line. A bot Tex runs on a computer is never held, though
  what it spends on Tex's own models counts.
- **The workspace's object keeps the count** (`workspaceStore/botsTotal.js`), from the same report of each answer that counts a
  project's cost ([project-cost](./project-cost.md)). A report sent twice counts once. It starts again at midnight Eastern.
- **It is held where a run starts** (`botRunner/gate.js`). At the total no paid run starts in a box. One already going
  finishes: taking its keys away would leave it spending with no way to save its work. A bot on
  Tex is asked before it starts and before each round Context sends, and a lent computer before each answer from a key.
- **"Raise for today" lifts one bot's limit, never the total,** and the pause mail says which of the two was met. After
  raising the total, that press starts what was held. An urgent line from the bot's person still starts a bounded number of
  runs past it, as with a bot's own limit.
- **Only a workspace owner can change the total.** The console's `writeNote` and the MCP `write_note` require an owner for
  `bots/about.md` (after path normalization), and so do move, copy, archive, trash, delete and version restore of that
  note or its folder. Editors and members can still edit every other note. The amount is named in the pause mail to the
  bot's person and manager.
- **The org page shows and controls it** (`projects/org-app/daily-cap-design.md`): the Spending section in the left rail
  shows today's spend and cap to anyone who can open `bots/about.md`, and an owner edits it there (with the same
  owner-only rule on the server). A blank or bare `daily_total:` is $0, not no cap.

So it can be passed, by what the runs already going still spend, two hours of each at most. Reserving an amount for each
run would hold money back from the others, so it isn't done.

The tests are in `botSpend.test.mjs`, `botRunnerGate.test.mjs`, `texLimits.test.mjs` and `loginOut.test.mjs` in
`apps/mcp/test`.
