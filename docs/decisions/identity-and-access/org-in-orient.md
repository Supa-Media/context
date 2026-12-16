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
- what changed since the bot's previous check-in: a seat it took, a
  republished chart, an edited policy note. A cheap check-in
  (`orient { for, check: true }`) carries one line when the chart moved for it,
  pointing at the full orient.

**Why from the live chart.** Bots hosted outside Context (an assistant in
another app) learn the organization only from what orient returns, and Context's
own runner starts every run with `orient { for }`. Reading the chart each call
means a republished chart reaches every bot on its next orient with nothing to
redeploy or re-prompt, and nothing in the text belongs to one organization: a
workspace with no published chart gets no section, and a public connection never
does.

**What a simplification would cost.** Caching the chart, or writing an
organization's rules into the prompt, leaves a moved bot working its old seat
until someone edits it by hand. Listing powers straight from the links, without
`assistantsWithPower`, would tell a bot it still acts for someone whose grant
was revoked. `apps/mcp/test/orgGuide.test.mjs` fails on both.

**Open.** "Since your last check-in" uses the check-in record, so a position a
bot lost is said as "the chart was republished", not by name: the chart keeps no
history of former seats. Project mail (`projects/<slug>/mail.md`, `to:
"project:<id>"`) is in the mail lines; bot-to-bot mail in `inbox/mail/direct` is
added to `ORG_MAIL_LINES` when it ships.
