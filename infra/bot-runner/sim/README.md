# The runner simulator

Plays whole days of the bot runner on your own machine and scores it out of 100. It is free: no model, network or
container is used. (Asked for by Dev, 2026-12-23; the plan is SUPA-325.)

```
pnpm install
pnpm sim                          20 random days, then the known failures
pnpm sim --seed 7                 one day again, exactly as it was, with every gap
pnpm sim --seed 7 --trace         the same, minute by minute
pnpm sim --scenario after-main    one known failure
pnpm sim --against ../main        the same days on another checkout too ("was" is that one)
pnpm sim --var HUMAN_REPLY_SLOT=0 one of the runner Worker's settings changed
pnpm sim --card coordinator=on    one line changed on every bot's card
```

`--against` takes a checkout with its own `pnpm install`. `--days`, `--hours`, `--calm` (no trouble) and `--json` also
work. A pull request that changes the runner gets this beside its base in the Workers job's summary.

## The score

| Part | Points | Full marks |
|---|---|---|
| People answered | 30 | every message answered within a minute; at 30 minutes one earns nothing |
| Asks closed | 20 | every ask between bots closed |
| Tasks finished | 20 | every piece of work finished, its next steps with other bots included |
| Stalls caught | 15 | a silent process noticed within 10 minutes and a poll; a stopped bot's person told |
| Tokens per finished task | 10 | no more than the scripted work itself needs |
| Helpers busy while work waits | 5 | no work waits while a helper is free |

Above these come three scores of their own, each out of 100 with the raw numbers beside it (asked for by Dev,
2026-12-23). They are not part of the runner score, so that one can still be compared with older runs.

| Score | What the 100 means | Beside it |
|---|---|---|
| Tokens for the money | all the token money went to work that finished | dollars per finished task, and where the rest went: reading and handing out, stalls and second tries, work never finished |
| Runtime for the money | some thread was making progress in every hour a box was up | box hours and their price per finished task |
| Work done | every task and every project finished (the average of the two shares) | both counts; a project is 4 tasks given one after another |

Every report ends with the numbers it assumes: model and box prices from the runner's own lists, and the tokens per
turn, which are made up. Compare two versions with them; don't read them as a bill.

It scores the runner, never a bot's judgment: the scripted bots always do the right thing when they get the chance.
Compare two scores from the same command. The number alone depends on how much trouble the days hold.

## What is real

- **Real:** the `BotRunner` class and Worker, the box's work command, helper supervisor and reply slot, and the
  gateway's mail delivery, wake limits, start check, card lookup, work list and mail write.
- **Coordinators:** a card with `coordinator: on` runs the real loop and thread tools (`coordinator.mjs`,
  `coordinatorTools.mjs`) once the checkout has them; only each wake's turn is played. Before that the card line does
  nothing, as in production.
- **Played:** the model (`bots.mjs`, a script that reports a token count per turn), Cloudflare's container and storage
  (`world.mjs`), the mail itself (`context.mjs`) and time (`clock.mjs`). `box.mjs` follows the shell in `scripts.js`
  and `harnesses.js` by hand, so **a change to `runCommand` or `withPool` needs the same change there**.
- **Not covered yet:** Codex and Antigravity runs, a warm box's real snapshot, setup scripts, and what a real model
  would decide.

## Adding to it

A new failure from production goes in `SCENARIOS` in `days.mjs`; a new kind of trouble goes in `TROUBLE` there and
`#happen` in `world.mjs`. `world.items` holds every item that reached a box, for checking that a signal arrived.
Names and mail are made up, always.
