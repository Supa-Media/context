# Orient tells a bot how its organization works, from the live chart

*Decided by Dev2, 2026-12-16*, as part of the Organization and Authority
project: "if I refresh the other bots, will they get the new system, roles, org
chart, policies"; "the next time they orient and a position has changed, they
should see the new position"; "this should work for other organizations as
well".

**The rule.** `orient { for: "<bot>" }`, and the plain overview for a
connection bound as a bot the chart seats, carry a section "How this organization works",
built on the call from the workspace's published org chart and its policy
notes (`apps/mcp/src/orient/orgGuide.js`). It says:

- the positions the caller holds now: id, title, who it reports to, who reports
  to it, its areas and its folder;
- the assistant powers it holds and for which person's positions, checked the
  way mail, asks and memory check them (a revoked or lapsed link is not listed);
- the mail rules: the organization's mail policy note when one exists (front
  matter `policy: mail_reach` under `policies/`, enforced or advisory as it
  says), position mail in `inbox/mail/direct`, answering by reference, and where mail
  to a person's position goes;
- the other notes under `policies/`;
- where lessons go: `organization/positions/<slug>/`, never the bot's folder;
- what changed since the bot's previous check-in: a seat it took, the
  owner's grants republished, an edited policy note. A cheap check-in
  (`orient { for, check: true }`) carries one line when the chart moved for it,
  pointing at the full orient.

**Why from the live chart.** Bots hosted outside Context (an assistant in
another app) learn the organization only from what orient returns, and Context's
own runner starts every run with `orient { for }`. Reading the chart each call
means an edited position note reaches every bot on its next orient with nothing to
redeploy or re-prompt, and nothing in the text belongs to one organization: a
workspace with no position notes gets no section, and a public connection never
does.

**What a simplification would cost.** Caching the chart, or writing an
organization's rules into the prompt, leaves a moved bot working its old seat
until someone edits it by hand. Listing powers straight from the links, without
`assistantsWithPower`, would tell a bot it still acts for someone whose grant
was revoked. `apps/mcp/test/orgGuide.test.mjs` fails on both.

**Open.** "Since your last check-in" uses the check-in record, so a position a
bot lost is not named, and a changed manager or area is not yet said: the chart keeps no
history of former seats. Project mail (`projects/<slug>/mail.md`, `to:
"project:<id>"`) is in the mail lines; bot-to-bot mail in `inbox/mail/direct` is
added to `ORG_MAIL_LINES` when it ships.

## Every rule a bot reads says "mail the position" (Dev2, 2026-12-16)

After positions shipped, most bot asks in @supa still named a bot (about 4 of
296 lines on Dec 16 used `role:`). The org section was right, but bots run on
cheap check-ins and the bot runner, which never show it, and every other rule
they read said "name the one bot": the bot mail rules, the check-in's answer
line, the write tool's `mail.to`, the bots and areas folder lines, and the
runner's brief. Each now says that where a chart is published, work that is a
position's job goes to `role:<pos-N>` in `inbox/mail/direct`, and a bot is
named only for what is nobody's job.

The gateway also answers a bot's new line to a seated bot by name with the
position and the call that mails it (`tools/notes/mailSeatHint.js`), and logs
`mail_named_seated_bot` so the habit can be counted. It still sends: refusing
or rerouting is a separate call for the owner. A reply in a thread, a person's
line and a line to a role, a project or everyone are never touched.

**What a simplification would cost.** Dropping the hint, or putting "name the
one bot" back in a rule, brings the old habit back with no signal.
`apps/mcp/test/mailReach.test.mjs` and `apps/mcp/test/botMailRules.test.mjs`
fail on both.

## A changed chart or guide refreshes every seated bot (Dev2, 2026-12-16)

Dev2: "can we just force a full refresh, a full orient?" Bots run on cheap
check-ins, so a new rule (mail the position, keep lessons in the position's
folder) never reached them. Now a seated bot whose previous check-in is older
than the chart's last publish, or older than `ORG_GUIDE_REVISION` in
`orient/orgGuide.js`, gets the full orient on its next check-in, once, as a
first check-in does. Republishing the chart is the owner's refresh button;
bumping the revision at merge is the code's. The bot runner now starts every
run with `orient { about: "org" }`, the org section alone, because its work
list never shows the full orient.

**What a simplification would cost.** Back to one line on a change, and bots
keep working from memory written before the rule. `apps/mcp/test/orgGuide.test.mjs`
fails.

## A changed policy is named at the next check-in (Seyi, 2026-12-26)

Seyi: "is it possible to make projects automatically get new rule changes?"
Policies changed and nobody was told: only the full orient named them, and a
bot on cheap check-ins rarely gets one. Projects also copied the rules, so an
ended rule went on holding finished work.

- An ordinary check-in by a seated bot has one line naming the policies
  changed since its last one. A bot runner's bot is left out, because it gets
  the next line on every run and its check-ins must not cost more reads.
- `orient { about: "org" }`, which the bot runner reads first on every run and
  which has no last check-in to measure from, names those changed in the last
  day. It already listed the two policy folders, so this reads nothing more.
- Both say that a policy wins over an older line in a project note, and the
  policies section says to link to a policy, not copy it.

A check-in lists the two policy folders alone, never the whole tree; where the
store can't, it says nothing. Only policies the connection can see are named.

**What a simplification would cost.** Without the line, a rule reaches a bot
only when somebody retells it. `apps/mcp/test/orgGuide.test.mjs` fails.
