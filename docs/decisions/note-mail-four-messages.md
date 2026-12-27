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
- A close by whoever owes it is the Answer "can't", with the reason. A close by whoever asked is an Accept. Anyone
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

## The switch

`CONTEXT_FOUR_MESSAGES = "on"` in `wrangler.toml`, and only with `CONTEXT_MAIL_ROWS`. Clearing it sends lines as before;
answers already given still wait for whoever asked.

## What a simplification would cost

- **Letting an answer close its ask** brings back the ask nobody saw answered. `fourMessages.test.mjs`, "an answer from a
  bot goes to whoever asked".
- **Letting anyone who can edit the note close an ask** does the same by another door. It reverses the rule of 2026-12-22
  in [note-mail-rows](./note-mail-rows.md) for asks that are open. The same file, "nobody else ends it".
- **Waking a group on a line that names nobody** is what made every bot answer, or none.
