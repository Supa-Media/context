---
name: objective-led-area-chart
description: Turn one top-level objective into areas, owners and metrics in a Context workspace's Areas folder. Use when the user wants to set up or rethink their areas, org chart, scorecard or metrics around a goal ("100 paying customers", "what should each area own"), or asks what each area contributes.
---

# Objective-led area chart

A workspace's Areas folder is its chart. Each area is a folder, and its seat
is a few front matter lines in the area's `about.md`. The app draws the List
and the Chart from those lines, so this skill is a conversation that ends in
note writes, never a separate store.

    ---
    owner: "@maya"
    delegate: Grok Bot
    metrics: [Weekly engagements · target 200]
    approvals: [Every outbound send needs the owner's approval.]
    contributes: drives
    ---

    # Marketing

    Engages potential customers and helps them become buyers. Drives the
    objective: more engaged people should mean more first-time customers.

Call `orient` with `area: "areas/<area>"` to see how one area is set up now,
and `orient` with `about: "roster"` for who holds what.

## The order to work in

Objective, then contributions, then areas, then metrics, then owners, then
how each number gets collected. Settle each with the user before the next.
Ask in plain words, a few questions at a time, and keep a list of what is
still open. Never invent a date, a target or an owner: write "not set" and
say what is missing.

1. **The objective.** The outcome, who counts, by when, and the counting
   rules (repeat customers counted once? refunds excluded?). Write the rules
   as the first paragraph of the Areas folder's own `about.md`, under its
   heading, and the objective's number as that note's `metrics:` line
   (`metrics: [Paying customers · target 100]`): the Chart's top box draws
   it with a progress bar.
2. **Contributions before departments.** Ask "what must happen for the
   objective to become true?" Each answer is a candidate area. Do not add an
   area because a standard department list has one.
3. **Areas.** One folder per contribution, with a simple name (no
   ampersands). The first paragraph of each area's `about.md` says, in one
   sentence, how it contributes to the objective. If the user wants it, add
   the kind of link as `contributes:`, one of `adds up` (part of the
   objective's number), `converts` (turns people into it), `drives` (a hunch
   until the numbers show it), `protects` (a guardrail, such as a margin
   floor) or `comes first` (a dependency). It is optional and shows only in
   the area's side panel.
4. **One metric per area.** If an area needs a second number, make a
   sub-area. The `metrics:` line names the metric, with its period in the
   name (`Weekly engagements`), and its target after a dot:
   `· target 200`, `· target at most 2`, or `· target 100 by Dec 31` when
   there is a date. A sub-area deeper than the Areas folder also needs
   `area: true` or a seat line to count as an area. A
   target the user has not agreed is written `· proposed target 200`: the
   app draws it grey with no verdict until someone marks it agreed.
5. **Owner, executive assistant, approvals.** The owner is the person accountable for
   the outcome. A bot can act for the owner (the
   `delegate:` line), as their executive assistant or for this area only, when it has the inputs, tools and
   permissions to move the number; it never holds a human judgment (approving
   designs, checking physical stock, signing contracts). Anything that spends
   money, sends outside, or cannot be taken back goes in `approvals`.
6. **How the number arrives.** One of: a connected source (check its exact
   fields before promising it), rows in the area's `metrics.csv`
   (`date, metric, value, source, by`), both, or "not measurable yet" with
   the next setup step written in the body. Name who adds the rows and how
   often.

The test for every metric: if this number changes tomorrow, does the owner
know what to look at or do? If not, pick another number.

## Numbers that do not add up

- Never add unlike units, and never sum sub-areas into a parent unless the
  user defines the formula.
- Work out percentages from the counts underneath, not by averaging
  percentages.
- Do not call a count unique unless people were deduplicated. A sum across
  channels with unknown overlap is a total of actions, not of people.
- Missing data is unknown, never zero. Do not write a reading nobody took.
- Made-up or sample numbers never go in a real workspace's `metrics.csv`.

## Organizing without losing anything

Folding an area in the app only hides it. Grouping moves an area under a
parent without changing its metric. Merge two areas only when the outcome
and the owner are really the same, and carry over every metric, approval and
note. Split when a distinct outcome or owner appears. Move an area the user
is not pursuing now to the archive rather than deleting it.

## Writing it

- Show the user the whole proposed chart (areas, contribution sentences,
  metrics, owners) as a short list and wait for their yes before writing.
  Writing a chart does not turn on any routine, connector, send or purchase:
  each of those is its own ask.
- `fetch` each `about.md` first and pass its etag back with `write`, so a
  concurrent edit is caught. Change only the front matter and the first paragraph;
  leave the rest of the note as it is.
- After writing, give the user the Areas folder link so they can see the
  chart, and list what is still open (targets not set, sources not
  connected).

If no `context` MCP tools are available, tell the user to run
`npx -y @supa-media/context install`.
