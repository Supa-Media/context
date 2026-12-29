# Date properties

## Selected property edits (2026-12-28)

An SDK list cell or MCP `write.save` property patch changes only the requested
fields. It updates the note version and normal workspace metadata while leaving
Markdown dates as written. A later automatic rewrite could touch the wrong
note after a move. Whole-note saves retain the behavior below.

## Context fills a note's date created and date modified itself (2026-11-10)

Dev2 asked (2026-11-10) that a note's `date created` and `date modified` fill
themselves. They used to fill only when the note was edited in Obsidian with
the Linter plugin; notes written in Context kept them empty.

**Opt-in, one key at a time.** Only a key the note's front matter already has is
filled, and a missing key is never added. The usual spellings count, in any
case: `date created`, `created`, `date_created`, `created_at` and `date
modified`, `modified`, `updated`, `date_modified`, `updated_at`. A key whose
value is a list, or words that are not a date ("by hand"), is left alone. Tex's
own folder (`tex/`) is left out, since Tex keeps the dates it writes there.

**What each gets.** `created` is filled only while it is empty, from the note's
first save (its tree row's `created` clock), and never overwritten; with no
first-save time it waits rather than guessing. `modified` is set on every
content save, a person's or an agent's. A save that changes nothing but date
values is not content (`contentChanged`), so the stamp cannot set itself off.

**Format.** The note's own date values are copied first, then the format most of
the workspace's notes use (asked of its object by name only, never a value),
else ISO 8601 with the offset. Linter's `dddd, MMMM Do YYYY, h:mm:ss a` is
read and written exactly. Always the workspace owner's zone
(`/gateway/time-zone`, the account zone the app keeps in step with their
device), else the routines' default; never UTC, so a copied `Z` value is
written with its offset.

**When, on the server.** An agent's `write_note` is stamped in the same save,
so the etag it gets back covers the dates (no CONFLICT on its next write) and
the change log has one entry. A person typing saves about once a second, so
their saves are never stamped one by one: each content save waits three
seconds (`DATE_QUIET_MS`) behind its answer, and only the save still current
then stamps, as one collaboration edit that merges into open editors like an
agent's (the cursor does not move). That edit records no activity line and
sets off no wait of its own. A conflict means somebody else saved first; their
save stamps after its own pause.

An agent's save asks what its stamp reads (the note's dates from the object,
and the owner's zone from the control plane only where the object keeps none
from the last ten minutes) beside its find, for a private connection, and reads
the answer at the stamp (2026-11-24, Speed: the zone's ask was a median 399 ms
awaited after the checks). Asking ahead only reads; the zone is left on the
object when the stamp uses it, as before.

Since 2026-11-24 (Speed, round 2: that ask still cost about 300 ms on a
save whose kept zone was older than ten minutes, nearly half of them) the
zone also rides on `/gateway/binding`, as `ownerTimeZone` beside the binding:
the same answer `/gateway/time-zone` gives the same token, read with the same
two proofs. The workspace's object keeps it in its sealed copy of the binding,
and a write to the owner's `accountTimeZones` row clears that copy in every
workspace they made, as a change to the binding's own rows does
(`credential-basics.md`, "Never stale past a change"). So a save reads the zone
from the binding its store opened from, and asks `/gateway/time-zone` only
where the binding did not say (an older copy, or the read failed).

**Backfill.** `manage` action `fill_dates` (owner only) is the one pass over
notes written before: the object names the notes with an empty date key
(`dateGaps`), and each is filled from its row's clocks, with `modified` from
its last save, not now. It reports how many it filled. Only a workspace whose
notes live in its object can be read this way.

Where it lives: `apps/mcp/src/notes/dateProperties.js` (the rules, pure text),
`notes/dateStamp.js` (when), `workspaceStore/dateFacts.js` (what the object
answers), `controlPlane/timeZone.js` and the Convex route in
`functions/lib/gatewayRoutes/routines.ts`.

**What a simplification would cost.** Stamping every collaboration save rewrites
front matter on every keystroke and doubles the change log; stamping an agent's
write afterwards hands it a stale etag; adding missing keys writes into notes
that never asked. `test/dateProperties.test.mjs`,
`test/datePropertiesWrite.test.mjs`, `test/objectDateFacts.test.mjs` and
`test/dateStamp.test.mjs` fail if any of these is reversed.

## Every note carries created and modified, behind a flag (2026-12-09)

Sayo asked (via Billy, t_8iuz; built for Steve Jobs, t_t5rr) that every note
carry created and modified dates as properties, written by Context on the save
and not by an agent, with the notes written before backfilled, so Tex can read
them and filter by them. This reverses "a missing key is never added" where the
deployment's `CONTEXT_NOTE_DATES` covers the workspace: `on` for every
workspace, or a list of workspace names (`@supa,@alice`). Unset, it is off, and
everything above holds unchanged. Previews have it on. Staging and production
had it for `@supa` first, then for every workspace once Bug Basher's QA of
saves, rewrites and the `@supa` backfill passed (Steve Jobs, 2026-12-09). Other
workspaces get the keys on their next save; their older notes wait for a
`fill_dates` run.

With it on, a plain note (`name.md`; not a `.page.md`, `.html.md` or any other
`name.kind.md`, not the root `activity.md`, not an encrypted or empty note, not under `tex/`) that has no
key of a role gets `created:` and `modified:` at the end of its front matter,
or in a new front matter block. A key of either role in any spelling counts, so
a note with `date created` gets no `created`. Values follow the rules above:
the note's own format, else the workspace's, else ISO 8601 with the owner's
offset. The same three moments add them: an agent's `write_note` in the same
save, a person's typing after the pause, and `fill_dates`.

An agent that rewrites a whole note without its date lines gets them back as
they were: `created` always, and `modified` while nothing but date lines
changed (`contentChangedBesideDates`). Dropping the lines is not an edit.

The backfill (`fill_dates`, owner only) asks the object for notes missing a key
too (`dateGaps` with `missing: true`). `created` is the earlier of the row's
first-save clock and the note's oldest saved version (`noteVersions`), since a
row moved into the object later carries the move's time; `modified` is its
last save. Where neither keeps a time (old notes on @supa whose first version
says "time not kept": Bug Basher's QA, t_4s40), `created` is the earliest time
known of the note, its own `modified` value or its last save, so every filled
note has both keys and `created` is never after `modified`. The earliest of
the first save, the note's own `modified` and its last save wins, since a
history whose only time is a stamp an earlier pass made reads as "today".
A note whose `created` reads later than its `modified` is listed again and
its `created` set to the `modified` value.

With it on, `read_note`'s header also carries `created:` and `modified:` in
ISO 8601 UTC beside `etag`, `path` and `visibility` (Tex Worker, t_l1kn: Tex's
`newerNote` setting reads them). `created` is the note's own `created` value
where it reads as a date and is earlier than the row's first-save clock, else
that clock; `modified` is the note's own `modified` value where it reads as a
date, else the last save. The row's clock is only the fallback because it also
moves when Context writes the dates themselves: after the first @supa backfill
(2026-12-09) every filled note's row said "modified today". The object answers them with a
`dates` ask that skips the format scan (`clocksOnly`).

Where it lives: `apps/mcp/src/notes/addedDates.js` (the flag and the rules),
with the moments in `notes/dateStamp.js`. `test/addedDates.test.mjs` fails if
the flag stops gating it, a rewrite loses its dates, or the backfill stops
reading version history.
