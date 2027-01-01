# Agent Mail is four messages: Ask, Answer, Accept, Update

Decided by the owner, 2026-12-27 (SUPA-493). It replaces the 32 ways a mail line could be sent, of which bots used
three, and the rules that closed an ask by themselves. On 2026-12-26, half of the first answers to an ask went to
"everyone": that wakes nobody, yet it counted as the receipt, so the ask closed and whoever asked never heard.

| Message | What it does | Who may send it |
| --- | --- | --- |
| **Ask** | One named owner owes an answer. A question back is an Ask under the first, whose clock stops until it is answered | anyone |
| **Answer** | Settles one ask, done or can't. It always reaches whoever asked, and waits there | whoever owes the ask |
| **Accept** | Closes an ask. Before there is an answer, it takes the ask back and tells the other side to stop | whoever asked, or their manager once they are gone |
| **Update** | Nobody owes a reply, no bot is woken, and no ask moves | anyone |

The same rules hold for people and bots. Nothing closes by itself.

## What a line is follows from the thread

`apps/mcp/src/tools/notes/fourMessages.js` decides it on every send, before any other rule runs, so an answer is not lost
because a bot picked the wrong kind:

- A plain reply by whoever owes the ask is their Answer, whatever reader it named.
- A close by a bot that owes it is the Answer "can't", with the reason. A person's plain "Mark done" of an ask they owe
  is the Answer done, and "can't" only where they say so (`cant: true`). A close by whoever asked is an Accept. Anyone
  else's is refused, and told who can.
- A person never picks. A reply to an answer asks again; a plain "thanks" accepts it; a message to one bot is an Ask.
- In a group a name is an Ask, and a line that names nobody is an Update. Naming two makes two Asks, each in a thread of
  its own.
- The older kinds still work: `note` and `ack` are Updates, `approval` an ordinary Ask, `interrupt` an Ask unless Tex
  sends it.
- What a person asked is theirs alone to accept. An assistant who writes for their position never accepts for them.
- The third question back under one ask also asks the manager of whoever owes it to settle it.

Work that is finished still ends its own asks (SUPA-325): that is the one close no person or bot sends.

## How it is written

Nothing new is stored beside the note. A thread's own lines say who asked, who answered and who still owes
(`packages/shared/src/texShared/mailThreads.cjs`), and the line format is the one every older reader knows:

- An Answer is a plain reply that starts `[answer]` or `[answer: can't]`.
- An Accept is the `[close]` line there always was. Where somebody else in the thread still owes an answer it is an
  `[ack]` that starts `[accepted]`.
- An Update is an `[ack]` in a thread, or a note to everyone.
- An Ask of a person where a handle can't be the reader starts `[asks @name]`, on a line to everyone.

A message that starts with one of these tags itself is refused, so nobody settles an ask by typing.

An answered thread is **waiting on whoever asked**, not in a state of its own. Every list, badge and wake already keys on
who a thread waits on, so an answer to accept shows wherever an ask does. Threads from before keep the old reading: only a
tagged line behaves the new way.

## A bot writes out the creed before it mails a person

Decided by the owner, 2026-12-27. Messages to people were long, full of internal codes, and not about what the person
needed. Instructions at the start of a run did not hold, so the words come back at the moment of sending: a tool of its
own, `send_to_human`, whose fields are filled in this order.

1. **`creed`**, copied word for word. Without it the message is refused, and the refusal carries the creed.
2. **`why`** this person needs this now. They never see it.
3. **`text`**, and who it is for.

Then a small model reads the message against the creed (`tools/notes/humanLine.js`). It hands a message back at most once,
and with no model, or a slow one, the message goes: the check never holds an answer.

- It covers every ask and answer from a bot to a person, by position, handle or thread. Ordinary mail to one is refused
  and names the tool. An app holding an older list of tools sends the same words in ordinary mail.
- Between bots there is no creed and no check. Nor is there on an Update, on a line Context writes itself, or on Tex's
  own lines, which have their own rules.
- The creed is a note, `organization/policies/company/creed.md` with `policy: creed`: its first quote. A section headed
  with a person's handle holds what they asked for, and comes with every message to them that is handed back.
- `CONTEXT_HUMAN_CREED = "on"`, under `CONTEXT_FOUR_MESSAGES`. The tests are `humanLine.test.mjs`.

A tool of its own costs one more name in every app's list, against [six tools](./gateway-protocol/six-tools.md). The name
and the first field are the point: an argument on `write` is read after the message is already written.

## What the app shows

The gateway says how the reader may end each thread, `ends`, and the app draws that and nothing else
(`apps/mobile/features/console/agentMail/data/ends.ts`):

| `ends` | The key | When |
| --- | --- | --- |
| `accept` | Accept | They asked and it is answered. One press, and the box under it asks again |
| `take_back` | Take it back | They asked and nobody has answered |
| `cant` | Can't do this, with why | It waits on them. To answer it they reply |
| `done` | Mark done | Nobody owes anything in it |
| null | none | It is somebody else's to end |

Remind me later and Archive follow that key on every open row, whatever `ends` says: they end nothing, and change only the
reader's own list ([note-mail-rows](./note-mail-rows.md)).

Undo is offered only for `done`, and for those two. An accept, a take back or a can't has been told to the other side, so what changes it
is a reply. In a group the box says "To" and who it asks (`parts/AskTo.tsx`): a tag picks them, a reply starts from
whoever is replied to, and with no one the box says that no one will answer.

## Comments

A comment thread is the same four messages, read from its own lines: a tag asks, a reply answers, and whoever asked
resolves it to accept ([comments](./comments.md#a-tag-asks-a-reply-answers-resolving-accepts)). An answer in a comment
waits in its asker's list and is accepted from there too.

## Projects

Handing over a project or a step is an Ask, done or can't is its Answer, a review's sign-off is its Accept, and a progress
note is an Update. Project work is handed over in the project and not in mail too (Seyi, 2026-12-27: "Only in the
project"). A can't goes back to whoever asked, and a finished project waits for its owner to accept it: see
[project-handoff](./app-and-console/project-handoff.md).

## The switch

`CONTEXT_FOUR_MESSAGES = "on"` in `wrangler.toml`, and only with `CONTEXT_MAIL_ROWS`. Clearing it sends lines as before;
answers already given still wait for whoever asked.

## What a simplification would cost

- **Letting an answer close its ask** brings back the ask nobody saw answered. `fourMessages.test.mjs`, "an answer from a
  bot goes to whoever asked".
- **Letting anyone who can edit the note close an ask** does the same by another door. It reverses the rule of 2026-12-22
  in [note-mail-rows](./note-mail-rows.md) for asks that are open. The same file, "nobody else ends it".
- **Waking a group on a line that names nobody** is what made every bot answer, or none.

### Shared inbox projection

Mail, comment and project receipts keep their existing identities. The SDK projects each open receipt as an interaction. Lifecycle work carries the step's expected action. A direct human assignment stays with that person. A finished project awaits acceptance separately. Explicitly withdrawn requests remain inspectable until the original assignment is cleared.

Formal approvals take precedence over explicit expectations, which take precedence over inferred wording. For eligible personal requests the gateway may refine the SDK label using a bounded model call. Only labels and scoped digests are cached in worker memory. Missing or slow inference leaves the SDK default intact. Changing a label cannot authorize an action, finish work, or change routing. Replies use the original transport and protected decisions stay at their source.

A reached manager can resolve ordinary escalated mail in Needs you. The
existing close action verifies the chart, age, edit rights and policy first.
Only that internal action can mark the line as an escalation resolution,
signed by the person acting. A plain mail close keeps its usual rules.
See the reached lead test in closeAsks.test.mjs.
