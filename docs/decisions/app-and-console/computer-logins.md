# An environment's logins on its person's own computer

Seyi (as Dev2), 2026-12-25: a bot's computer should be an empty bucket "where we can inject all the details needed from
bot-dev to have it run properly, claude, codex, github, env variables", and, of whose they are: "the environment itself is
still a note that they own". Until now a bot on a computer used whatever that computer was signed in to
([computers](./computers.md), "A server only for your bots").

**Context adds the login to the request; the computer never has it.** Non-negotiable 1 stands as written: a login is
decrypted in the gateway, at request time, and is never on a device. The computer's runner sends the run's requests for
certain websites to `POST /machines/out` (any method), and Context adds the login, sends the request on and streams the answer
back (`apps/mcp/src/http/loginOut.js`). The assignment names those websites and nothing more (`logins`).

It is off for everyone (`bots.computer-logins`), and is nothing without `bots.dedicated-computers` and
`bots.grant-per-run`. It stays off until Bug Basher has passed it in writing.

## Who may use one

- **Only the person who saved it, on their own computer, for their own bots.** The computer must be marked as kept for its
  owner's bots, which only that owner can do in the app. In a shared workspace a colleague's login for an environment of the
  same name is neither named nor opened.
- **Only from the version they approved.** The person approves a bot's card and environment, setup script included, as one
  hash of the exact text. A changed one starts nothing on that computer, with or without a login, until they approve it
  again. "Last saved by the owner" was not enough: a bot, and every app the person connected, saves notes as that person. So
  the approval is taken from the app's own session alone. The run is built from the words that were hashed, never from a
  second read or a listing.
- **The approval says what it lets a bot do, and can be taken back.** The bot's panel has a Logins row, for its own person
  alone and only while this is on. It names every website a run may use a login for, says a run may do there whatever the
  login allows, names each GitHub repository of the environment and what the bot may do there with Context's own access, and says that the bot's mail, its MEMORY.md and other notes beside its card aren't part of it. It says when the yes was given and which of
  the two notes changed since: the approval keeps a hash of each beside the one it is checked by, and no rule reads those
  two. Taking it back stops new runs there and ends the logins of one going now;
  only the person can, in the app, and it works with the switch off or the card gone
  (`apps/mobile/__tests__/botLogins.test.ts`, `apps/mcp/test/loginRuns.test.mjs`).
- **One environment to a computer.** The first login run fixes it; taking the mark off clears it. A bot of another
  environment waits.
- **Never beside somebody else's work.** The computer can't be lent, to a chat or to other people's bots, while such a run is
  on it, even if the mark was just taken off.

## What every request must show

The workspace object decides (`workspaceStore/loginRuns.js`), because it holds the computer's key, its mark, the run and the
approval. It asks for a signature by that computer's key over the computer, the run, the method, the whole address, the time,
a one-use number and the hash of the run's own Context grant. So a copied pairing opens nothing without its key, a request
works once, and one run can't speak for another. The run must be live on that computer and before its deadline. The gateway then
resolves the run's grant itself, and it must be that person's and that bot's.

**Access ends with the run.** While an answer streams, the object is asked again every 15 seconds, and the answer is cut once
the run is over, the mark is gone or the approval was taken back. At the run's deadline it is cut at once. **Stop ends the
logins itself:** from that moment the run gets no login, whether or not its computer ever answers that it stopped.

## Where a login may go, and what comes back

- The exact website it was saved for, over https, and nowhere a redirect points: redirects are handed back.
- For Claude, OpenAI and ChatGPT, only the paths the coding tools need to ask a model. For any other website, no path that makes, shows
  or changes logins (`allowedAddress`). Each part of a path is read word by word, so `/keys/1` and `/createToken` are both
  refused. That also refuses a few harmless addresses with "key", "token" or "secret" as a word: better than a run that
  makes itself a login that outlives it. Headers that make a website act on another address or method are left out.
- An answer that repeats the login is refused, or cut if it is already streaming (`http/loginScan.js`). Only an ending that
  could be the start of a login waits for the next piece, so a stream is not held up. A website that wanted to give a login
  away could still disguise it; it is one the person saved the login for, and it has it already.

**Codex on a ChatGPT sign-in** (`apps/mcp/src/http/codexSignIn.js`). ChatGPT turns away requests that come straight from a
Worker, so Context hands the finished request to the bot runner's Worker, over the private binding it already has, and that
sends it from the small ChatGPT container cloud bots use. No new service: `codexWayOut` is the one place that names it, and the
container has to outlive the bots' own boxes or be replaced there first. Codex asks which account it is on before it asks a
model; Context answers that itself, with a made-up name. Any other answer that names the real account's id is stopped like one
that repeats the sign-in; to be tried on the real ChatGPT before this is switched on, since an answer that names it as a matter
of course would never arrive. A user's id or email in an answer isn't looked for, and would reach the computer. A bot stays on one
sign-in until OpenAI says its plan is used up, because a conversation holds parts only its own account can read. The rest of the
account (its conversations, settings, apps and plugins) is refused.

**Turning sign-ins off reaches computers too.** With `CONTEXT_BOT_ENVIRONMENT_SIGN_INS=off`, no new run is offered an
environment's Claude or ChatGPT sign-in and a run already going gets none for its next request. Saved keys go on working.

**Nothing that passes is kept.** No address, header, body or answer is written or logged: only ids, which kind of login, how it
ended and the website's status. The gateway's own request logging is off (`invocation_logs = false`), and the address travels in
a header with "token" in its name, which Cloudflare leaves out of its logs.

## What it does not do

- **It does not keep a login's use from the person's other programs.** During a run, another program running as the same user as
  the bot may use what the run uses. It can't take the login away with it. Accepted for the owner's own bots alone.
- **It does not judge what a bot reads.** Notes beside the card, such as its MEMORY.md, are not part of the approval. A bot that is
  talked into something can use its logins for it until its run ends, as it can in the cloud.
- **Not in the first version:** GitHub and Antigravity.

Reversing any of this fails `loginRuns.test.mjs`, `loginOut.test.mjs` or `loginCodex.test.mjs`; each check there was broken on purpose and seen to
fail.
