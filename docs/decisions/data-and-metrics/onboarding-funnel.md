# Tex onboarding metrics: events, life rungs and the Lab's counts

*Approved to build by Sayo through Billy, 2026-11-30 10:52 PM ET, with the listed defaults ("Yes, start building
onboarding with those defaults"). The design is `@supa` `projects/tex-onboarding/brain-dump-2026-11-30-sayo-seyi.md`
(A6, B2a, B3, Success metrics); the sub-project is `projects/tex-onboarding/metrics.md`. Billy's privacy call
(decided by Billy, 2026-11-30): inferred facts and suggested workspaces are saved only after the person confirms them;
the Lab and anything outside the owners stays counts only; per-person rows are fine in the owners-only
`onboarding.csv` and `rungs.csv`, keyed by the MAC'd person id like every usage sheet, with no names, numbers,
message text or raw mail-derived content.*

## What is recorded

- **One row per event, codes only** (`texOnboardingEvents`, `apps/convex/functions/texOnboarding.ts`; the words in
  `lib/texOnboarding.ts`):
  - **step**: a setup step (`name`, `handle`, `about_you`, `gmail`, `curated_list`, `checkin`) and its outcome
    (`offered`, `done`, `declined`, `skipped`, `own` for doing it without an offer);
  - **connect**: a product (`gmail`, `calendar`, `chat`, `connector`) and its moment (`started`, sent to Google's
    screen; `returned`, back from it with a code; `finished`, the connection saved; `failed`, with a cause code);
  - **fact**: a number Tex reports when it changes (`about_me_areas`, `checkin_on`, `web_sign_in`) or the control
    plane does (`saved_login`, when a vault add link is spent; `real_asks`, below).
  A step repeating its latest outcome, or a fact its value, adds nothing. Every connect moment is kept.
- **Who records what.** The control plane records each Google connect's moments where they happen
  (`lib/googleConnect/attempts.ts`, the callbacks in `googleConnect.ts` and `calendarConnect.ts`, the bindings and
  failures) and a saved login (`vault.ts`). Tex's Worker records the setup steps and its facts by phone
  (`POST /agent-texts/onboarding`, behind `AGENT_WORKER_SECRET`, ten a call, unlisted words dropped).
- **Real asks are counted from Tex's turns** (`countRealAsk`, called where a turn is logged, `agentTurns.ts`): a 1:1
  text Tex answered with at least one tool that worked is one more, up to 100. A greeting with nothing done, a group
  text or a failed turn is not one. Habit is three (a metric threshold, tune later).
- **The door is not an event.** It is the sign-up channel and `ref` each account already has (`signupChannels.ts`,
  `sign-ups.csv`).
- Deleted with the account (`lib/account/personalRows.ts`).

## The life rung is derived, never a gate

`lifeRung(facts, t)` (B2a) reads facts with their times, so the same facts give the same rung now and at each
checkpoint (a day and a week after sign-up; metric checkpoints, tune later). A person is on the highest rung whose
facts hold, in any order:

- **(d) Active:** a routine in `tex/routines/` (or the check-in) is on, and a calendar, another connector or a saved
  login.
- **(c) Known:** About me has two or more areas (a metric threshold, tune later).
- **(b) Set up:** a handle, Gmail connected or its step settled, and the about-you step settled. An offer alone
  does not settle a step.
- **(a) Knows nothing:** an account.

The capability catalog's "has it" marks come from the same facts (Habit is three real asks, a metric threshold).
Facts the control plane already keeps are read, not copied: the handle (the personal workspace), Google
connections, other connectors and routines.

**Left (A6, 2026-12-09).** A person has left when their account is at least 14 days old and they have not texted
Tex 1:1 in 14 days (a metric threshold, tune later; `LEFT_AFTER_DAYS`); never texting counts from sign-up. It is
derived at the moment it is read, from their latest texted 1:1 turn (`agentTurns`, client texts, kind one, in their
personal workspace), so nothing new is stored and a text brings them back. The Lab map counts it (`left`), and
`rungs.csv` carries the day of that last text (`last_text`, empty if never) so a metric note can count it at its own
threshold. Nothing here tells Tex what to do (Sayo's principle: inform Tex, don't
decide for him).

## Where it is read

- **The Lab's onboarding map, counts first** (`POST /agent-texts/lab-onboarding`, a developer only): people per
  door, per step outcome and per life rung (now, day 1, day 7), connect moments per product and failures per cause,
  catalog marks and second Gmails, over the people who signed up in the last N days (at most 90, and at most 300
  people, said as `cut`). Never a person.
- **The usage source** (`usage-source.md`): `onboarding.csv` (one row per event: person MAC, kind, name, outcome,
  cause, value; 400 days) and `rungs.csv` (one row per person who signed up: sign-up day, rung now, day 1, day 7,
  1 or 0 per catalog entry, and the day of their last 1:1 text, `last_text`, added to old sheets on the next run). Owners only and keyed by the person MAC, as every sheet there, so metric notes in
  `data/metrics/` can count them with `count(distinct …)`. Both are optional sheets: Sync now makes them.
- **The person's own Tex** (`POST /gateway/tex-onboarding-state`, through `tex_connectors` `onboarding_state`;
  2026-12-01, capability ladder design B2a: "Tex is given each person's state each turn, as information"): their own
  life rung now and their catalog marks, as codes and booleans, for the Nudge's `<state>`. Since 2026-12-27
  (SUPA-349) also `aiApp`: whether an AI app of their own (Claude, ChatGPT, ...) is connected now, for a later Tex
  change to decide whether to offer one. Tex does not use the field yet. Null means it couldn't tell, never no
  (`apps/convex/functions/lib/aiAppConnected.ts`).
  It is not a catalog mark, so the rungs and counts don't change. Only the owner of their
  personal workspace, off the token's own grant, the mail-health rule (`clearOwner`); null for anyone else. It is the
  person's own state shown to their own assistant, never a person shown to staff, so it is not the per-person view
  Billy's call holds back. Tests: `apps/convex/__tests__/texOnboardingState.test.ts`,
  `apps/mcp/test/onboardingState.test.mjs`, `apps/mcp/test/texConnectors.test.mjs`.

**What a simplification would cost.** Storing the rung instead of deriving it would let it drift from the facts and
make day 1 and day 7 unreadable after the fact. Letting Tex send free text, or a step name not on the list, would put
a person's words in a sheet. A per-person Lab view is staff access to user data, which Billy's call keeps to counts. Tests: `apps/convex/__tests__/texOnboardingMetrics.test.ts`, `apps/mcp/test/dataSyncUsage.test.mjs`.
