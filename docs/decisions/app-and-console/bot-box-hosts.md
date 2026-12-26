# One file reaches a bot's box, so it can run on another host (SUPA-316, 2026-12-25)

Seyi, 2026-12-25: hosts are "empty buckets where we can inject all the details needed from bot-dev". A server of our own
is to run the same box Cloudflare runs, filled from the bot's environment for each piece of work. The design is
[in Context](https://context.lc/console/supa/projects/hetzner-bot-runner-migration/server-as-empty-box.md).

So everything the runner asks of a box goes through `boxOf(ctx)` (`infra/bot-runner/src/box.js`): start it, run a
command, route a host, keep its files, stop it. No other file names `ctx.container` or an intercept's handler. A route is
passed as `egressPlan`'s own data, so another host can carry it out its own way. A secret still goes to the handler
outside the box and never into it.

Every box is still a Cloudflare Container, and nothing else is built.

**What reversing it costs.** A second host would need its own copy of the runner. `infra/bot-runner/test/box.test.mjs`
fails when another file reaches the container.
