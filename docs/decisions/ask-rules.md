# Standing rules for asks: a plain note settles the next ask of its shape (2026-12-22)

Asked by the owner, 2026-12-22 (SUPA-292), on having an assistant work the asks waiting on them: "teach it how to
resolve feature similarly shaped asks, and like really only get to the things that truly do need me to resolve". And
the same evening, on who may close an ask: "I don't think we should have like access rules, hard rules in the MCP
stopping asks from being closed. Like, it should be like as easy to edit like a regular note."

## The decision

- **A rule is one note**, `organization/positions/<position>/ask-rules/<name>.md`: its settings are the front matter,
  its name is its title. It is read again on every look (`workspaceStore/asks/rules.js`), so editing, switching off or
  removing the note is all it takes, and nothing is kept beside it. It stays with the position when the holder changes,
  as the rest of that folder does ([position-memory](./identity-and-access/position-memory.md)).
- **"The same shape" is said in words a person can check**: who asks, words in the subject, mail or a page's comment,
  days quiet, past due, and words that stop it. No model decides a match, so a rule does the same thing every time and
  the person can see why.
- **A rule closes by itself, and the record keeps it honest.** The close says which rule and why, whoever asked is told,
  and reopening is one step. A rule never approves anything.

## Teaching one

`manage asks { op: "teach" }` writes the note through the same save as any note (`tools/askRules.js`), so who may write
one is who may write that position's records: its holder, their assistant or an owner. It answers the open asks the rule
fits now, so a rule that catches too much is seen as it is taught. A change says only what changes, `on: false` stops
it, and archiving the note removes it. `op: "rules"` lists them with what is wrong and how often each was reopened. A
rule that already says the same is refused rather than kept twice. On the Asks list an ask carries `rule` where one
fits; that is never `looked`, which only an assistant saying so sets.

## When rules run

Behind the person's own Asks page, behind the list their assistant reads, and behind the assistant's own check-in, where
those asks are in its inbox (`asks/ruleRun.js`). A Lab test chat reads the real list, so nothing runs behind one. The
answer goes out, then what the rules fit is closed through the one close act (`asks/closeAsks.js`), at most ten asks a read. It runs only
in a session of the person the rules are for, in their app or as the one bot on that connection, so nothing holds a
permission to close asks while nobody is there. The reason and the rule's name are read from the rule inside the close;
a caller's are ignored. `CONTEXT_ASK_RULES=off` stops all of it without touching a note.

## When a rule settles nothing

`asks/ruleNote.js` reads a rule and `asks/ruleMatch.js` picks one. Every doubt leaves the ask for the person:

- **A line that can't be read turns the whole rule off** and is named. Skipping a misspelled `unless:` or `from:` would
  close asks its writer meant to keep.
- **A rule for anyone about anything is refused**, and so is a subject made only of common words. A rule that keeps
  asks for the person (`then: ask me`) may be as wide as they like.
- **Two rules that would say different things settle nothing**, and both are named. `ask me` beats any other rule.
- **Words nobody could read stop a rule that has an `unless:`**: a page's comment, or a thread over 50 lines.
- **An ask that was reopened is left alone** until a newer ask arrives in its thread.
- **A rule reopened three times since its note last changed stops closing**, and the next run turns its note off with a
  line saying why. Editing it and turning it on again starts the count over.
- **Never by a rule**: a review, a thread with a line marked `[approval]`, a lifecycle step, a project's assignee line, or an ask on a position the rule's
  folder is not for.

The facts a match rests on are read from the ask's own rows, not from the caller, and `ruleAllows` is asked again inside
the close, so naming a rule that does not fit closes nothing.

## An ask nobody answers closes by itself (Seyi, 2026-12-23)

Seyi, asked how long an ask may sit with no reply: "I'd say 3 days". It goes to Closed for you with Reopen, marked as
the company's rule, and whoever asked reads why. There is no "stale" label: that was a second name for the same thing.

- **The workspace's setting, not ours.** `closes_unanswered_after_days: 3` in its asks policy turns it on, and
  `closes_unanswered: preview` only lists what would close (`manage asks { op: "rules" }`, `unanswered`: the asks, how
  many stay, and how many are not read yet). A workspace
  that says nothing keeps every ask, and a misspelled setting is off.
- **Only an ask in mail that waits on a person.** What bots ask each other is theirs to settle.
- **Never**: an approval; a thread opened again once; one over 50 lines or 12,000 characters; a review, a project's
  step or a page's comment; and anything that wants a yes, or is about money, somebody's safety, privacy or access, or
  broken or held work.
- **A small model reads for that last kind** (`asks/ageJudge.js`), because only an approval is marked. A list of words
  was tried first (#1326): of 55 plainly said asks it was to keep, 53 would have closed, and a much longer list still
  missed a third of new ones while keeping "No spend involved" open for good. The model reads each ask once, past the
  days, and its verdict is kept in the workspace's object (`ws_ask_ages`: the thread, when it last changed, yes or no,
  never a word of it). An ask closes only on a kept "may close", so an error or an unclear answer keeps it open and is asked again a day later,
  and a self-hosted gateway with no model closes nothing by age. It can only keep an ask open, so this is not a rule
  judged by likeness: what may close is still decided by the setting and the days.
  No preview holds a model key, so its prompt is tried by hand with production's: the Ask Age Probe workflow has it
  read the made-up asks (`scripts/ask-age-asks.json`) and fails if one that should stay open would close.
- **A person's own rule is asked first**, so `then: ask me` keeps an ask past the days, even where the bot closing it
  can't open that rule.
- **It runs where somebody already is**: behind the person's Asks and their assistant's check-in, as a standing rule
  does, and behind the check-in of the bot that asked, which may close its own ask. There is no timer and no new
  permission. That bot reads what closed in the same answer; a managed bot, which works from a list, is woken instead.
- **The close asks again.** The setting, the days and the verdict are read inside the close, so naming the setting for an
  ask it does not fit closes nothing. The asks policy judges the close like any other.

Held by `apps/mcp/test/askUnanswered.test.mjs`.

## A bot answers another bot in 30 minutes (Seyi, 2026-12-24)

Seyi, asked why bots gave each other a day to answer: "asks should be in orders of 30 minutes". An ask between two bots
had no due time, and nothing read the one its words named.

- **The number is the workspace's, and Context enforces it.** `bots_answer_within_minutes: 30` in its asks policy gives
  every mail ask an agent sends to a bot a due time that long after it was sent. A workspace that says nothing, or
  misspells it, has none.
- **The words can only make it sooner.** "By 10:15" counts; "by tomorrow noon" does not move it, and the send says so.
- **Both bots see it.** The one that owes the answer has the due time in its list, soonest first, and an ask it only
  acknowledged counts as work again once it is late. The one that asked has the late ask in its own list, so it can ask
  somebody else.
- **The bot that asked has to act on a late one.** It is work in its list, not something it waits on: listed as waiting,
  as it first was, every bot skipped it. Writing in that thread after the due time (who has it now, or a second ask)
  takes it off, and one the other bot said it is on only waits. Late asks alone wake their asker once, then again only
  when another goes late or after the usual six hours' rest, never at every look.
- **Time passing decides nothing.** A late ask is not closed, answered or approved, and nobody else is told. Sending
  every late one to a manager or an assistant was left out: that is Seyi's to decide, and it could bury them.
- **Not** a person's ask, an ask on a person (an assistant still has a day), a project's step, or an ask whose bot
  recorded what it waits on, which is left out of the asker's list.

In `apps/mcp/src/workspaceStore/asks/answerBy.js`, held by `apps/mcp/test/askAnswerBy.test.mjs` and, for the wake,
`workWake.test.mjs`.

## What a simplification would cost

Keeping rules in a table hides them from the person and from export. Letting a model judge likeness makes a close
nobody can predict or correct. Taking the caller's word for a match lets any caller sign a close with a rule's name.
Held by `askRuleNote.test.mjs`, `askRulesObject.test.mjs` and, through the gateway's own door, `askRulesReach.test.mjs`
and `askRuleRun.test.mjs` in `apps/mcp/test/`.
