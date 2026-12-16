# An Executive assistant acts for a person only under a named power

Decided 2026-12-16 for the organization and authority core (SUPA-228 Step 0),
replacing person-card and area `delegate:` lines.

An Executive assistant is an ordinary bot position. What it may do for a person
is written on its Acts-for link in the published authority chart, as named
powers, each granted on its own:

- `mail`: receive the person's mail and act on it;
- `obligations`: answer and close asks and review requests owed by the person;
- `routine`: one eligible vote on routine decisions under the policy file;
- `personal`: settle the person's personal approvals as their own ruling (opt-in);
- `admin`: take the person's owner steps over MCP for them (opt-in; see below).

A link may limit its powers to some of the positions the person holds.
Reserved calls never reach an assistant; the policy file keeps them.

## Grant-down

The person grants powers, and so does a person above them in the published
chart: a human position that is an ancestor, through `parent`, of every
position the link covers (Dev2, 2026-12-16). A manager grants and revokes
powers for the people under them without waiting on each person; a peer, a
report or a bot above grants nothing, and a `parent` chain that loops makes
nobody an ancestor. The grant names its grantor in `grantedBy`, so the
published chart records who granted what for whom. A position that already holds a power may pass it to
another position, never wider in powers or positions than its own, and never to
its own position or to another position held by the same bot. A grant traces
back to the person through live links, so a passed-on power lapses with the
grant above it. Without this, a bot could widen what it can sign for a human by
granting to itself.

`mail`, `obligations` and `personal` have one home for each of the person's
positions: passing one on moves its home to the receiver, and two unrelated
assistants holding it is refused at publish and fails closed at read.
`routine` is a vote and `admin` a set of owner steps, so several assistants
may hold either.

Every act is recorded as "assistant for person, under power".

## Delegate lines retire at each person's cutover

A person is cut over once the published chart names an assistant, a bot of
their own, holding their `mail` power. That assistant is then their seat: it
replaces their person card's `delegate:` line and, because a seat comes before
an area's own line, every area `delegate:` line on areas they own, for area
mail, role mail and orient alike. New seat and area delegate lines are refused
for them; `null` still removes an old one. A person who is not cut over keeps
today's lines. Positions under `CONTEXT_ORG_CORE_HOLD` cut nobody over;
the hold is empty everywhere since 2026-12-16 (Dev2), a rollback only.

Human positions carry account ids, not handles, so the person is matched
through the assistant's bot card owner, never a position's text: an edit to a
position note cannot send one person's mail to another person's bot. Tests:
`apps/mcp/test/assistantSeat.test.mjs`.

## Flag and rollback

Behind `CONTEXT_ORG_CORE` (`on`, or a list of workspace names; anything else is
off). Off, a chart that carries powers is refused and nothing reads them. On in
staging and production since 2026-12-16 (Dev2); the flag stays as the rollback.

Tests: `apps/mcp/test/assistantPowers.test.mjs` (including the manager case) and the assistant-powers case in
`apps/mcp/test/authorityAction.test.mjs`. Removing the self-grant check or the
flag check fails them.

## The `admin` power: owner steps over MCP, never for itself (Dev2, 2026-12-16)

Dev2: "anything I can do you can do, thats how it should be"; "anything should
be able to be done through the MCP". Publishing the chart and switching a bot's
harness needed an unbound owner connection, so a person's own connector bound
as their assistant had to send the person to the console.

A connection of the person's own account (a workspace owner), bound as a bot
holding a position whose live Acts-for link to the person carries `admin` on
the **published** chart, may:

- publish the chart (`project_authority configure`), changing only links to the
  person's own positions. An added link never comes from a position its own bots
  hold, and carries no power or position its own link lacks. The rules, their
  pinned policy revisions, who approves each area, and every position (holder,
  manager, areas) stay as published: an organization file or a policy edited to
  seat or name the bot, or to move someone's mail under its person, is not
  endorsed by its publish. The person's own
  publish is unchanged;
- test and switch how the person's other bots run (`bot_run` models, test,
  switch, status), never its own bot, and never a sign-in, disconnect or Google
  step.

`admin` is not an acting power: it reaches neither the person's mail, asks,
votes nor position memory. The chart record carries `publishedBy` (account,
assistant, its position, the person's position, power), and both steps log who
acted for whom beside the call's audit record. Without the guards, a bot that
could edit organization files or policies would publish itself a wider seat.
Tests: `apps/mcp/test/assistantAdmin.test.mjs`.

## A connection takes off a bot binding itself (Dev2, 2026-12-16)

"you shouldnt be bound as any of those bots, you are not a bot". `manage area
{ unbind_bot: "<bot>" | true }` takes one or every binding off the calling
connection, which is its person again. A connection binds only itself, so
unbinding gives back no more than it had before it bound. Refused for a managed
bot run (the runner binds its grant as the bot every run), a computer job, a
helper and a Tex chat, whose binding is not their own choice. Tests:
`apps/mcp/test/botUnbind.test.mjs`.
