# A stuck bot's question is answered by its lead or a stand-in (2026-12-28)

Seyi agreed on 2026-12-27 that bots own projects from start to finish, that policies and leads settle what comes up, and
that a project should not stop because another bot is paused. A bot with a question no policy answered could still only
wait for one.

- **One action** (`apps/mcp/src/tools/notes/askLead.js`, write action `ask_lead`). `ask` gives back an answer already on
  record. Otherwise it asks the lead: the seat above the asking bot's in the org chart, or the one named in `seat`.
- **An awake lead is mailed; otherwise a stand-in answers.** Away is what a send already says of its reader: paused,
  offline, or a card its runs can't read (`mailReaders.js` `unwakeable`). Busy is no answer in 30 minutes, and the bot
  makes the same call again to get a stand-in. When it can't be told, a stand-in answers.
- **The stand-in is a seat's fresh subagent,** started like a [seat check's](./seat-checks.md) with a one-time ticket and
  Context's own instructions (`seatSubagent.js` holds what the two share). Its answer is mailed in the project's `mail.md`
  as a closed thread.
- **A stand-in answers a choice and nothing else.** New access, spending and what can't be undone wait for the real lead,
  however long. The bot says which it is, so the stand-in is told to hand back one that was called a choice, and once a
  question is known to be the lead's own, calling it a choice again changes nothing. No spending at all is the starting
  point, not a decision of Seyi's: the draft policy's $20 a project was never agreed.
- **Every answer is a rule** in `organization/decisions.csv`, one row a question (`projects/decisionSheet.js`). The same
  question from any project gets it back. A yes to a reserved question holds for that project and that one time.
- **A person overturns one in its `overturned` cell,** which is always open and comes before the answer. Every other cell is
  written by `ask_lead` alone (`decisionRowsProblem`, `ownRowsProblem` in `tools/notes/write.js`). The app's editor, which is people,
  is not held to this.
- **A project fewer people see keeps its own `decisions.csv`,** no wider than the project. Its lead is asked in the
  project's own `mail.md` too, when that lead can open the project; a lead who cannot open it is never named in its
  mail, and a reserved question there is refused. The question's row is saved first and the mail second, and one thread
  per question is found by the question's id, so a call cut short or repeated keeps one row and one thread.
- **What it is not.** It is not a security boundary, for the reasons [seat checks](./seat-checks.md) are not: a subagent
  has its bot's own login. No access rests on an answer: whoever turns access on still checks for themselves.
- **Rejected:** a model call in the gateway (a second way to run a stand-in, outside the bot's daily limit); a table of
  decisions (a person reads and overturns them in a sheet); matching questions by meaning (a near miss would hand a bot
  the wrong rule, so only the same words match, and the stand-in reads the sheet for the rest).

`askLead.test.mjs` in `apps/mcp/test/` fails if any of it is reversed.
