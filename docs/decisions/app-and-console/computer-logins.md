# An environment's logins on its person's own computer

Seyi (as Dev2), 2026-12-25: a bot's computer should be an empty bucket "where we can inject all the details needed from
bot-dev to have it run properly, claude, codex, github, env variables", and, of whose they are: "the environment itself is
still a note that they own". Until now a bot on a computer used whatever that computer was signed in to
([computers](./computers.md), "A server only for your bots").

**Context adds the login to the request; the computer never has it.** Non-negotiable 1 stands as written: a login is
decrypted in the gateway, at request time, and is never on a device. The computer's runner sends the run's requests for
certain websites to `POST /machines/out` (any method), and Context adds the login, sends the request on and streams the answer
back (`apps/mcp/src/http/loginOut.js`). The assignment names those websites and nothing more (`logins`).

It is on for everyone, with no switch, since 2026-12-26: Seyi turned it on for everyone, Bug Basher passed it in writing
the same day, and bots on the shared server have worked this way since. It was behind `bots.computer-logins` until then.

## Who may use one

- **The bots of the person who saved it, and any bot here whose card names that person's environment**
  ([workspace-environments](./workspace-environments.md), 2026-12-26; only their own bots until then). The computer must be marked as kept for its
  owner's bots, which only that owner can do in the app. A server that gives each run its own box may be kept for every bot
  of the workspace instead ([server-boxes](./server-boxes.md#a-server-for-every-bot-of-its-workspace)): each run there gets
  the logins of the one environment its card names. A colleague's login for an environment of the same name is neither named
  nor opened, unless the card says it is theirs.
- **Only on a Linux computer.** Nobody has used a real login on a person's own Mac yet, so a bot that needs one doesn't
  start there and says it needs secrets (`machineRoom.js` `takesLogins`). A bot whose environment has no login runs on a
  Mac as before. The rule goes once somebody has tried it on a real Mac.
- **Only from the version they approved.** The person approves a bot's card and environment, setup script included, as one
  hash of the exact text. A changed one starts nothing on that computer, with or without a login, until they approve it
  again, but for the one approval below. "Last saved by the owner" was not enough: a bot, and every app the person connected, saves notes as that person. Through MCP,
  an unbound owner or their explicitly delegated admin can use `bot_run` with `logins-status`, review the card
  and environment, then send that exact `version` to `logins-approve`. An assistant cannot approve or wake itself.
  MCP defaults to one card. On the owner's own connection, `logins-status` returns `all: true` when shared approval
  is available. Pass `all: true` with the exact version to `logins-approve` for the same coverage as the app.
  A delegated administrator still acts on one card. Use `logins-withdraw` for individual access. When status shows
  `backAll: true`, the owner's explicit `logins-withdraw` with `all: true` withdraws all their approvals in that workspace.
  Use `wake` to queue work or `restart` to stop a computer or runner run before waking it. Check
  `status` for the result. Tex threads use `work-act` instead. A server that boxes each run is asked again as
  the run is assigned: a run that named no version is held there, never sent (`serverForAll.test.mjs`). The run is built from the words that were hashed, never from a
  second read or a listing.
- **On their own server, one approval covers all of their bots.** Seyi (as Dev2), 2026-12-26, "I hate that I have to approve
  each move", and yes to "Use one approval for all your bots on bot-dev, even when a bot or an AI on your account changes a
  bot's card?" It holds on a server kept for bots that is that person's own, for every bot of theirs in the environment, new
  ones too, while the environment note is word for word what they approved. A laptop, and a colleague's server, still ask
  for each bot. What it gives up was said on the card: their bots and connected AIs save as them, so a card one of those
  changes runs there without being seen.
- **Environments approved this way are one circle.** A bot of theirs may change its card from one to another, as it may add a
  bot to either, so approve only environments whose bots may reach each other's logins. One not approved this way still asks.
- **It stops at a card anybody else had a hand in.** The workspace object keeps, for every note, who saved it
  (`workspaceStore/noteSavers.js`), as each write lands. A save counts as the person's own only from an AI client or a bot
  they connected (`store/ownSave.js`). A save from the app doesn't count, even theirs: two people typing in one open note
  share their words, so the app of one can save what the other typed, and nothing in the save tells them apart. Nor does a
  group chat's, a synced table's, Tex's own (its texts, jobs, routines and other scheduled runs, which act on what others can write), one with no name, one written in two steps from the gateway, one that finished somebody
  else's half-done save, or a card that was moved, renamed or brought back. That bot then waits for its person's Approve on its page, which
  settles the card as they were shown it and nothing saved after. For a minute after that press only the exact words
  start, so a start that read an earlier card gets nothing from it. What was saved before the object began to keep this is
  not known, and the first press covers it.
- **A run already going keeps its logins when its card changes**, under either approval; a changed environment that is
  approved again ends them. **Taking it back takes back every bot's**, because the card may be unreadable and with it the
  environment. `apps/mcp/test/oneApproval.test.mjs` holds all of this.
- **The approval says what it lets a bot do, and can be taken back.** The bot's panel has a Logins row, for its own person
  alone. It names every website a run may use a login for, says a run may do there whatever the
  login allows, names each GitHub repository of the environment and what the bot may do there with Context's own access, and says that the bot's mail, its MEMORY.md and other notes beside its card aren't part of it. It says when the yes was given and which of
  the two notes changed since: the approval keeps a hash of each beside the one it is checked by, and no rule reads those
  two. Taking it back stops new runs there and ends the logins of one going now;
  the app can also do this with the card gone
  (`apps/mobile/__tests__/botLogins.test.ts`, `apps/mcp/test/loginRuns.test.mjs`).
- **One environment to a computer.** The first login run fixes it; taking the mark off clears it. A bot of another
  environment waits. A server kept for every bot is the exception: each run there is in its own box.
- **Never beside somebody else's work.** The computer can't be lent, to a chat or to other people's bots, while such a run is
  on it, even if the mark was just taken off.

## What every request must show

The workspace object decides (`workspaceStore/loginRuns.js`), because it holds the computer's key, its mark, the run and the
approval. It asks for a signature by that computer's key over the computer, the run, the method, the whole address, the time,
a one-use number and the hash of the run's own Context grant. So a copied pairing opens nothing without its key, a request
works once, and one run can't speak for another. The run must be live on that computer and before its deadline. The gateway then
resolves the run's grant itself, and it must be that person's and that bot's.

**Access ends with the run.** While an answer streams, the object is asked without a break, each question held until the answer
is no (`loginRuns.js` `live`), and the answer is cut within a second or two once the run is over, the mark is gone or the
approval was taken back (every 15 seconds until 2026-12-25). At the run's deadline it is cut at once. The program is told: an
event stream ends with an error event, and an answer of a known length comes up short of it. One of no known length goes to the runner in pieces with an end of
their own (`forwarder/pieces.rs`, from runner 0.3.1), and one without that end is an error to the program. **Stop ends the
logins itself:** from that moment the run gets no login, whether or not its computer ever answers that it stopped.

When one of these checks doesn't answer, it is made twice more, after 1 and 3 seconds, before the request is refused as
busy (2026-12-26). git never asks again by itself, so a workspace too busy for a few seconds left runs without a
repository. Nothing has gone to the website by then, and a request the object already took is never sent.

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

**A request ChatGPT refuses for being one too many waits in Context** (`codexSignIn.js`) for as long as `retry-after` asks, about a
minute, and is sent again, up to three times. Codex itself tries five times and then ends its run: on 2026-12-26 that ended six of
nine runs of one bot. It was refused before it ran, so nothing is done twice. A used-up plan is not waited for.

**One line per ChatGPT account for new turns** (`infra/bot-runner/src/codexLine.js`, 2026-12-26). ChatGPT starts only a few new
turns a minute on an account and refuses the rest with `turn_rate_limit_exceeded`; a turn that has started is never refused. The
account's own transport object holds the requests that start a turn and sends them in order: bots take turns, and one refusal stops the line for as long as ChatGPT asks. A bot's own turn has minutes and a
helper has hours, so own turns go before every bot's helpers, two for each one of the rest. An agent that Codex starts inside a turn
is one of the rest, and so is every request from a cloud box, which doesn't say whose it is. It never sends more than ChatGPT takes. After 170
seconds a request is handed the refusal, its conversation keeps its place, and the gateway doesn't wait again. The line is in
memory only and is no way round the limit: more turns than ChatGPT starts still means a second account or fewer turns.

**Codex's own headers go with every request**, from a cloud bot's box and a computer alike (`codexTransport.js`): `session-id`,
`thread-id`, `x-codex-*` and `x-openai-*`. ChatGPT finds what it has already read of a conversation by them. Until 2026-12-26 a cloud
box's were left behind, and 2 to 5% of its input came from ChatGPT's memory of the conversation, against 90 to 95% for the same bot,
model and Codex version on a computer. Dropping one is a cost no test of an answer shows, so `codexTransport.test.mjs` names them.

**Turning sign-ins off reaches computers too.** With `CONTEXT_BOT_ENVIRONMENT_SIGN_INS=off`, no new run is offered an
environment's Claude or ChatGPT sign-in and a run already going gets none for its next request. Saved keys go on working.

**GitHub** (`apps/mcp/src/http/githubOut.js`). A run gets it when its environment lists repositories and the bots' GitHub App is
for its workspace. Context makes the App's token for exactly those repositories, so GitHub itself refuses any other, keeps it in
memory for ten minutes and never sends it to the computer. The list is the one its person approved: it is kept with the run, and
a changed one needs approving again. Whether GitHub is offered at all is part of what they approve (the hash is `v2` since), so a
yes from before a workspace had it doesn't cover it. Whether the App is for the workspace is also asked on every request, before a
kept token is used.
The workspace objects' own Worker decides whether a run starts, so it has to read the same answer: it is told that the App is
there (`BOT_GITHUB_ON`) and never given its key.

- github.com: git's own three addresses of those repositories get the token. Any other page may be read as a stranger reads it,
  with no login, so a public repository can still be cloned and a release downloaded.
- api.github.com: the parts of a repository a bot works with (its files, branches, issues, pull requests, checks, releases and
  Actions runs), GraphQL, which `gh` uses, and search. The App's own rights hold there too: it has none to issues today. Its keys, hooks, people, settings, secrets and runners are refused, and
  so are GitHub's addresses that make a token. GraphQL is one address, so there only the token's own rights hold a run back.
- A GitHub key a person saved for themselves is never used: it may reach far more than the environment's repositories.
- A download of a private archive, a run's log or an artifact is answered with GitHub's own short-lived link. That link does
  reach the computer, and works for whoever has it until it runs out.
- A push may change the workflow files of those repositories, as in the cloud.
- Not yet: Git LFS and uploading a release's files. In JavaScript alone, looking a clone through for the token took about 18 ms
  a megabyte on a developer's machine, so a clone of a gigabyte or more should be tried before it is relied on.

**Nothing that passes is kept.** No address, header, body or answer is written or logged: only ids, which kind of login, how it
ended, the website's status and, for a model's answer, the model's name from our own list and its token counts
([bot-run-usage](./bot-run-usage.md)). The gateway's own request logging is off (`invocation_logs = false`), and the address travels in
a header with "token" in its name, which Cloudflare leaves out of its logs.

## What it does not do

- **It does not keep a login's use from the person's other programs.** During a run, another program running as the same user as
  the bot may use what the run uses. It can't take the login away with it. Accepted for the owner's own bots alone.
- **It does not judge what a bot reads.** Notes beside the card, such as its MEMORY.md, are not part of the approval. A bot that is
  talked into something can use its logins for it until its run ends, as it can in the cloud.
- **Not in the first version:** Antigravity.

Reversing any of this fails `loginRuns.test.mjs`, `loginOut.test.mjs`, `loginCodex.test.mjs` or `loginGithub.test.mjs`; each check there was broken on purpose and seen to
fail.

### DeepSeek Flash through OpenRouter on a dedicated computer

A computer can run the Messages CLI with a bot's own OpenRouter billing. The
gateway fixes the upstream to OpenRouter, DeepSeek Flash and the same private
provider order used in Cloudflare. The machine runs the tool with its normal
local forwarder. It receives no provider credential. Only the gateway contacts
the provider. The owner's shared subscription is never a fallback.

The CLI addresses Anthropic locally and adds turn identifiers ahead of the
shared instructions. For pinned Flash through OpenRouter, keep the CLI version
and entry point in that first system block but omit the known SDK turn fields
so repeated prefixes can match. Leave unfamiliar formats and messages intact.
Only provider usage confirms a cache hit.

Use a named environment, the Claude Code harness, OpenRouter billing and
`deepseek/deepseek-v4.1-flash-1214`. A legacy Flash card must likewise use
OpenRouter. The owner approves the exact card and environment in Logins.
Changing the card, including its pause state, changes that approval. Starting
a turn or helper requires a dedicated machine with forwarding. A missing
billing setup or unsupported model cannot use the machine's subscription.

Each paid answer keeps the existing run, project and duplicate-count guards.
Record observed model confirmation separately from the requested model.
Use OpenRouter's reported charge, otherwise mark the higher pinned rate as
an estimate. A token-count request does not represent a model answer.

### Deploying and withdrawing computer Flash

Deploy the workspace first, then the gateway. Keep cards paused until both run
the new code. Confirm both versions, then approve the final card on a
dedicated, forwarding computer. Run one capped request and verify the
provider, model and spend before enabling ordinary work. A missing usage
report is an incomplete answer. Reconcile uncounted or unwritten charges
against provider records before resuming.

Before rolling either service back, pause every computer Flash card,
withdraw its login approval and drain all outstanding runs and helpers.
Verify no live assignments remain. Older gateways do not understand
the stored provider marker and could use the environment's Claude login.
Do not reapprove or resume these cards on older releases.

### Accounting for an interrupted server request

Only Messages calls start a charge. After the gateway validates the saved
provider, the workspace transaction checks the current grant, card ID,
owner, approved version, card revision and both posted spending limits.
The limits count settled amounts. There is no cross-bot reservation.
Each operation is identified by workspace, run and nonce. It keeps the
original card and project attribution even if the card is later renamed.

The workspace records a pending operation before dispatch. Distinct
calls can overlap on one card while both posted balances have room at
admission. Calls already admitted can finish above either limit. Each
pending or ambiguous entry remains on file for reconciliation. Owner
status shows the oldest ambiguous entry first, then the oldest pending
entry if none are ambiguous. The same operation cannot start twice. A failed
admission never permits a provider call. Reconcile outstanding entries in
ws_flash_charges by run and nonce against provider records before retrying.
Only a known pre-dispatch refusal can cancel a pending operation.
Settlement posts the receipt, both totals and project usage together.
A lost acknowledgement retries settlement once, never the model request.
Withdrawal still preserves the charge. A fresh approval and deadline check
precedes release of the final event or the buffered response.

### Keeping one paid bot approved through instruction edits

An owner can use `logins-approve` with the current exact `logins-status` version and
`keepInstructions: true` for one Flash bot on their own dedicated, isolated server.
This authorizes future body changes from the owner's own connections, including their
bots. Use it only where those writers are trusted to direct paid work. The app shows
the effective setting. Ordinary approval restores exact-card behavior. Withdrawal still
ends access. This setting cannot accompany shared approval.

Each new launch checks the same workspace, owner, bot, machine, note identity,
path, frontmatter, parsed properties, environment and GitHub access. The workspace
checks the current card revision and saver history again at admission. Other editors,
collaborative saves and moves require review. An exact approval still works during
the saver settlement interval. A changed card can interrupt an existing paid turn.
The next launch reads the new instructions. Spending limits and per-request checks
remain in force.

### Locating interrupted provider requests

On the original owner's own computer-bot status, an open charge can include
`receipt.started` and, for an interruption, `receipt.finished` in epoch
milliseconds. They bound the local attempt, including any waiting. Older
records have no further detail. A current pending row can be a live call.

For new interruptions the gateway can also report the failure stage,
HTTP status and SHA-256 fingerprint of a well-formed OpenRouter
`x-generation-id` response header, if supplied. Compare the fingerprint
to the same digest of the provider's generation ID. No raw identifier,
prompt, answer, or error body is copied into this evidence. In particular
`network` does not establish whether the service received the request.
A timestamp, HTTP error, or absent match alone never establishes a zero
charge. This lookup does not change a receipt, authorize a retry, or
replace settlement against original provider records.

## Storage for replay checks

Live checks read the current run and approval. Only a signed use needs a replay mark.
The machine and nonce together identify one mark, so the table uses that pair as
its storage key (`WITHOUT ROWID`) and keeps the expiry index. On an existing workspace
the synchronous check changes the layout only when normal expiry has left the table
empty. With uninterrupted traffic it can keep the previous layout indefinitely.
Either layout rejects a repeat for the full window.
