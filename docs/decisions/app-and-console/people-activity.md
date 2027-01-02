# Staff see each account's last 30 days by name, as counts (2026-11-28)

Dev, 2026-11-28: "see who are the users that use our apps the most ... how many
texts sent, notes created etc", then "mcp tokens ..., human notes written or
edited, ai notes written or edited, human notes read, ai notes read", and "Texts
to Tex ... should not include heartbeats or anything else that does not
originate from the user".

The console's People page sorts by **Most active** and shows, per account, the
days they used Context, the texts they sent Tex and the notes created in
the last 30 days, their own count with AI's under it (Dev2, 2027-01-01: one total made
notes AI wrote read as the person's own); the person's side panel adds AI client calls, MCP tokens in
and out, notes created, edited and read by them and by AI, and one bar a day. Read once per visit by `consolePeopleActivity.peopleActivity`
(`apps/convex/functions/lib/adminFns/peopleActivity.ts`).

**Counts only, by account, for staff.** It is the same kind of fact the page
already showed by name (AI cost, last seen, AI clients): never a note's name,
path, id or words. The Context usage source stays as it is: its sheets land in
a workspace, so they keep naming a person by a MAC nobody can turn back; this
page is the staff console, behind `requireAdminActor`, and writes nothing
anywhere.

Where each number comes from, nothing read from a customer's own record:

- **Texts**: only what the person sent: 1:1 turns (`kind: "one"`) in their
  personal workspace (`agentTurnMarks`, 30 days). A heartbeat, a routine, a
  job, the app's chat, a group's turn (its sponsor's grant) and a mark from
  before turns had a kind are left out.
- **AI client calls** and **active days**: their personal workspace's
  `usage` points ([call-counts](../observability/call-counts.md); before
  2027-01-02, `usageDaily` and `usageActiveDaily`), plus any day with a text or
  a note.
- **Notes and tokens**: Analytics Engine points the gateway writes, indexed by
  the acting account id, each `app` (the person in the app) or `ai` (an AI
  client or Tex for them): `person-note` for each `create_note` /
  `update_note`, `person-read` for each note the app opened or an AI read, and
  `person-tokens` for each MCP call's tokens in and out
  (`apps/mcp/src/observability/callCounts.js`). These start the day they
  shipped; nothing before it can be rebuilt without reading
  editing history, which this never does.

A number nobody could read is a dash, never a zero. Tests:
`apps/convex/__tests__/peopleActivity.test.ts`,
`apps/mobile/__tests__/consolePeopleActivity.test.ts`, and the `person-note`
test in `apps/mcp/test/callCounts.test.mjs`.
