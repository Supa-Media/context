# Runners say what they can do, and threads go where they fit (SUPA-367, Seyi, 2026-12-24)

A bot's work list holds threads. A thread is the memory of one piece of work, and a runner is a place that work can run:
Tex's own Worker, Tex's box, the bot's environment, or a computer. A thread can be started again on another runner. Seyi,
2026-12-24: "each runners need to specify what capabilities it has. I feel like it's important to when distributing work."

Before this, a thread carried a fixed list of places and moved down it when one refused. Nothing said what a place could
do, and a bot allowed "any computer" always got the first one with room, so five threads could pile onto one of five.

## One shape, one match

`packages/shared/src/texContract/nodeRunner.cjs` holds both, so Context and Tex read them the same way.

- **A runner** says which engines it can start now, whether it has a machine, what of the internet and which repositories
  it reaches, who pays, its memory, whether it can go on with a conversation, and whether it is there and has room.
- **A thread** says what it needs. `pickRunner` drops every runner that lacks a need, then follows the card.

The rules, each with a test in `apps/mcp/test/nodeRunner.test.mjs`:

- **A known no is never overruled,** whatever the card asks. **Not known is not a no:** it comes after a runner that is
  known to fit.
- **The card's order decides the rest.** Needing no machine only makes our own models eligible. It does not move work, or
  its cost, off the plan a card picks. `only_my_computers` still leaves everything else out.
- **Among computers, the one with the fewest of this bot's threads is next,** then the one with the most room. A thread
  counts from the moment its runner is picked, so starts made together spread out.
- **A runner that is full, offline or closed for now is waited for** when nothing else fits. When no runner can ever fit,
  nothing starts, and the answer names the need that none has.
- **Every runner passed over says why,** so the bot and its page can too.

A bot whose card picks our own models (`harness: pi`) has its coding done by Claude Code in its environment, because those
models run no commands. When its card also has a `computer:` line (`any`, or one computer), that work goes to the computer
first and to the environment when the computer can't take it. No line means no computer, never "any" (2026-12-25).

## Who says what

Tex states its own Worker and box. `tex_bot { op: "runners" }` answers for the rest, to the bot's person or its own run
(`apps/mcp/src/botRunner/botRunners.js`), behind `bots.on-tex`, with computers only behind `bots.own-computers`.

- **Only computers the card lets the bot use are listed.** One nobody lent to it is left out, as one that doesn't exist is.
- **A bot's own box is `off` to Tex unless its card says `system: tex` with our own models** (`cardOnTex`) and
  `bots.grant-per-run` is on, the gate [`tex_bot_box`](./bot-box-helpers.md) holds a start to. Any other card's box still
  belongs to the runner, and two systems must not work one bot. The box names only the tools its card gives it.
- **What couldn't be read is an error, never a shorter list.** A vault that is briefly out of reach must not read as a bot
  with nowhere to run.
- **It is a description, not a permission.** `admit` and the environment's gate still decide as each run starts.
- **Names and counts only:** no sign-in, secret, variable or host.

## For the next runner release

A computer's runner program reports its tools, their sign-ins, memory and slots today. It does not report these, so they
are "not known" and no release was made for them:

- whether `gh` is signed in there, and which repositories it reaches (`facts.repos` is in the protocol and never sent);
- whether Antigravity is installed.

## Known limits

- An environment's `room` is not known to Context. The work list counts its own threads against the card's helper limit.
- An environment's memory is its whole box's, shared by every helper in it.
- An environment on the default network reaches only the hosts it lists, which is read as "not known" for work that needs
  the internet.

**What replacing it costs.** Going back to a fixed list starts work where it can't finish and finds out by failing. Letting
the card overrule a known no does the same. Reading "not known" as no would keep every thread that names a repository off
computers until each one has a new runner program.

Tests: `nodeRunner`, `botRunners` and `machineBots` (`apps/mcp/test`).
