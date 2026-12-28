# All the bots share one daily total (2026-12-28)

The owner set $30 a day for all bots together. Each bot already had its own `daily_limit`, and several bots under their
own limits could still add up to any amount.

- **The total is one line of front matter:** `daily_total: 30` in the bots folder's own `about.md`. No line means no total. A
  line that is no amount holds everything, so a typo never lifts it.
- **Only money that is really paid counts.** A bot whose card bills to a key, and a bot that runs on Tex. A bot on a
  sign-in has dollars at list price that nobody is charged for, so it is neither counted nor held.
- **The workspace's object keeps the count** (`workspaceStore/botsTotal.js`), from the same report of each answer that counts a
  project's cost ([project-cost](./project-cost.md)). A report sent twice counts once. It starts again at midnight Eastern.
- **It is held where a run starts** (`botRunner/gate.js`). At the total no paid run starts. Under it, a run may use at most
  what was left when it started or last renewed its keys. A bot on Tex is asked before each round. A total that can't be read
  starts nothing.
- **"Raise for today" lifts one bot's limit, never the total,** and the pause mail says which of the two was met. An urgent
  line from the bot's person still starts a bounded number of runs past it, as with a bot's own limit.

It can be passed by a little: runs already going at the same time are each told the same amount is left. Reserving an
amount for each run would hold money back from the others, so it isn't done.

The tests are in `apps/mcp/test/botSpend.test.mjs` and `apps/mcp/test/botRunnerGate.test.mjs`.
