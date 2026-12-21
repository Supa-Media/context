# A bot mails past its manager only as an escalation

*Decided by Dev2, 2026-12-16 10:51 AM ET.* The policy itself is a note in the
workspace (`policies/company/mail.md`, front matter `policy: mail_reach`); the
gateway enforces it on every bot send (`apps/mcp/src/mail/mailReach.js`,
`tools/notes/mailReachCheck.js`).

**The rule.** Read on every `write mail` line a bot (or its helper) sends, from
the org chart (the position notes, read by the workspace object) and the policy note's front matter:

- A bot's position may mail its own manager, anyone below it, its peers and
  any other position in the chart, except a position above its manager.
- Skip-level up goes only with `mail.escalation: "<reason>"`. It is sent, and
  the sender's manager gets a copy in their position conversation
  (`inbox/mail/direct`, standing thread "Escalation copies").
- An assistant holding a person's `mail` power has that person's reach as well
  as its own ([assistant powers](./assistant-powers.md)).
- People are never judged as senders. A recipient not in the chart, a line to
  everyone, and a reply in a thread the recipient (or its assistant) already
  wrote in are not judged: answering is not reaching.
- The note's `exceptions` (`{from, to}` or `"from -> to"`) always allow.
- `enforced: true` refuses before anything is written, naming the manager to
  send it to instead. Any other value sends with a warning line. Both log
  `mail_reach_refused` / `mail_reach_would_refuse` with position ids only.

**What a simplification would cost.** Reading the chart once per session lets a
reassigned bot keep its old reach; judging people would block the owner. A
failed chart or policy read sends rather than blocks: this is an org rule, not
an access control, and `canSee` still decides who reads what.

**The test that fails if it is reversed:** `apps/mcp/test/mailReach.test.mjs`.
