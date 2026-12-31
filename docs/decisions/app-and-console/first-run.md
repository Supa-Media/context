### A new workspace opens on "Start here" (Dev2, 2026-12-30)

Dev2, after signing up: "the setup note is there now but the app doesn't start off with it opened?" A new person
landed on "Choose a note" with the note only in the sidebar. The console now opens it the first time, as soon as setup
has put it there (`browsePane/useFirstNote.ts`). Once for each personal workspace, kept on the account as the
`first-note` message, so a reload or another device does not open it again. It steps aside for whatever the person or
the address opened first, and leaves a "Start here" older than seven days alone. Test: `firstNote.test.ts`; the real
sign-up is check 5 of `scripts/staging-starter-notes-live.mjs`.

### The setup checklist is gone (Dev, 2026-12-21)

Dev: "can we get rid of that wizard going through connection steps." The
"Set up @you · n of 4" widget and its "You're set up." card are removed from
the console, for everybody. Claude and ChatGPT open their guides from
Settings → Connections (`?connect=`), storage and "take everything with you"
are Settings → Storage, and the handle is in Settings. Two things went with
it and are accepted: the Discord join link, which only the done card showed,
is no longer on any app screen; and somebody who skipped storage in the first
run is no longer reminded in the console, only in Settings → Storage. The control plane's `retireSetupWidget` and `setupRetiredAt` stay
for app builds already installed that still call them. The section below is
kept as history; its widget bullets no longer describe the app.

### The first run is two screens, and the rest is a checklist in the console (2026-09-25)

The owner's design canvas draws the first run as **Sign in → Code → Handle →
Fork → "Take me to the console →"**, with one side track for somebody who
already has a bucket (Point at it → the report of what we found → the
console). What shipped before this was a ten-step wizard — name, fork,
storage, dry run, vault import, layout, tools, bootstrap, a "waiting for your
first tool" screen and a closing summary — and the owner's review of it on
staging was "why do we have 9 steps at onboarding… what I designed as the
screen is not what I can see here."

So the wizard stops at the fork. Everything after it is the canvas's
**"Set up @you · n of 4"** widget (W-07), floating over the owner's own
personal workspace: *handle, storage, notes, tools* (the last opening into
Claude, ChatGPT and the bootstrap prompt), with "You're set up." (A-09) drawn
over the workspace once all four are true. It lives in
`features/console/setupWidget/`.

- **"Start fresh" means the canvas's promise**: our bucket *and* the five
  standard folders, then the console. The layout is asked for the moment the
  bucket we made verifies, best-effort — a layout that fails to queue still
  lets them in, and the workspace's own band offers it again. A bucket
  somebody *brought* is never written a layout from the first run: the report
  comes first, and the console's `SetupPrompt` is the only thing that offers.
- **The folders being written are shown in the console, not before it.**
  Queuing the layout returns at once; the job takes a few seconds, and the
  first owner to sign up spent them looking at a fails-closed warning that
  `privacy.md` was missing. The binding now carries `scaffoldQueuedAt` from
  the queue until the job reports back, so the console opens knowing a layout
  is on its way and says so (`LayingOutPage`) in the document area, where a
  note would be: the app's own empty page, the # writing itself over "Setting
  up your folders", then "Your folders are ready" for a moment, and the root is
  re-read. It was a line and a chip for each folder, which looked like nothing
  else in the app (Dev2, 2026-12-29); the folders are the sidebar's to show.
  "Add the five main folders?" waits too, as it offered the folders already on
  their way. The warning and the
  "empty" card wait for the truth, and a stamp nobody answers stops counting
  after two minutes. A holding screen in `/welcome` was built first and
  replaced the same day: the owner wanted the person in their workspace, with
  the folders arriving there. `browseSetupPrompt.test.ts` ("a layout on its
  way") fails if the warning comes back, and `onboardingMount.test.ts` fails
  if the first run waits.
- **Every row is done because of a fact**, never because somebody pressed past
  it: storage when the binding verified, notes when there are notes or a
  layout we wrote, tools when a client has actually called. `rules.ts` is
  pure, and `setupWidget.test.ts` fails if a row turns green on anything less.
- **Who sees it**: the owner of a *personal* workspace, at pointer widths,
  outside the demo, once the device has answered whether it was put away.
  Members get the shared welcome (`sharedWelcome.ts`); a phone keeps the
  workspace's own band, which carries the same offers inline.
- **Put away is a device flag**, for `contextIntro.ts`'s reason: whether a
  person has finished with a checklist is a fact about them on a screen.
- **Onboarding's primary action is the accent button.** The canvas draws every
  primary on these screens teal, and a secondary action beside it as an
  underlined link (`TextLink`) on the same line — never a bare ghost label
  floating at the other end of the row, which is what the review called out.
  Deleting a row somebody typed is a bin (`DeleteButton`), not the word
  "Remove"; removing something that already exists stays the two-step
  Remove → Confirm.

What a "simplification" would cost: putting the layout, tools or summary back
between the fork and the workspace is the ten-step flow this replaced.
`onboardingFlow.test.ts` ("there are four screens at most") fails if a fifth
screen is added.

## Connecting an AI is a guide that checks itself (2026-09-25)

The setup widget's last row is "Connect your AI", and it offers two tiles,
Claude and ChatGPT. Each tile opens a full-screen guide at `?connect=`, drawn
beside `?settings=` so the note stays open underneath. The owner reviewed the
artboards on 2026-09-25 and decided three things:

- **The Claude app only.** The guide has no "which Claude" picker and no
  Claude Code step. Claude Code keeps its own row under Settings.
- **Every guide has a "Make it stick" step.** It hands over the one standing
  instruction, `CLAUDE_CUSTOM_INSTRUCTION` in `onboarding/agents.ts`, pasted
  into each agent's own custom-instructions field. A connector that the agent
  never consults is one that people give up on.
- **Claude's guide has an "Always allow" step** (added 2026-09-25 at the
  owner's request). Out of the box Claude asks before every Context tool call,
  which turns "check Context first" into a stream of prompts, so the guide has
  people set both tool groups on the connector to Always allow. ChatGPT has no
  such setting (it confirms each write), so its guide has no such
  step. Where a step names a settings page, it also has a button that opens it:
  Claude's instructions field is Settings › Account › "Instructions for
  Claude".
- **The last step is never a dead end** (owner, 2026-09-25). Every face of
  it has a way out that marks the guide done: "Skip for now" while nothing has
  arrived, and "Finish" as soon as one note has, since the connection is then
  proven. Closing with ✕ instead keeps the step to resume later.
- **Bringing over what the agent knows is the last step, and it is the check.**
  One prompt (`agentSetup/bring.ts`) asks the agent to orient, say where each
  note goes, write only what it knows, and finish with a "Getting started"
  note. It does not wait for a go, and it asks for one note per project, area,
  person or topic rather than highlights (owner, 2026-09-26): ChatGPT paused
  for confirmation and then wrote five surface-level notes, and it took a
  second prompt to get twenty projects. The topic picker is the checkpoint.

The guide moves on by itself, and only on facts the product already records:

- A live grant for that client means signed in.
- The gateway's agent-activity marks mean read and wrote.

No new backend was added. The "Getting started" note arriving is what ends the
run, so an agent with an empty memory still passes. It is told apart from a
full run, and the finish screen tells the person how to turn memory on.

"Always allow" and "Make it stick" are the steps that nothing can observe, so
they take the person's word. Two things the guide cannot see are covered by copy rather than
by a check:

- **ChatGPT's Deny.** It looks the same as "nothing written", so the stalled
  screen covers both.
- **An agent writing to the wrong workspace.** This would need a second
  workspace's activity, and it is not detected yet.

The guide used to be withheld from a shared workspace's owner because
`listGrants` once showed an owner every member's grants. Today each person sees only their own. That made the invited-member
path better than the path of the person who created the workspace, and it left
the owner with the unverified Settings form.

Resolved 2026-09-28: the guide is offered to every ordinary workspace member,
including a shared owner. Grant checks accept only rows whose `isMine` is true;
an older backend with no field stalls rather than accepting a teammate. Agent
activity now gives each grant an opaque activity id and carries a
separate opaque owner digest; the route compares that digest with the console
viewer and returns `self`, never an account id. The guide advances only on a
matching provider whose `self` is true. Shared activity can identify a teammate
or a named bot but keeps app names private. The replay keeps the distinction
between a person and an agent without returning client names. A teammate's
activity cannot sign the viewer in, complete their tile, or satisfy their bring-over check. The pinned read-only context and
the demo still have no guide.

What a "simplification" would cost:

- Ticking steps on a click would bring back the "connected" that nothing had
  connected.
- Dropping the bring-over step leaves a workspace that is still empty after
  setup.
- Matching an owner against every grant or every agent in the workspace lets a
  teammate complete somebody else's setup without touching their client.

`agentSetup.test.ts` fails if a step turns done on anything but the viewer's own
grant or mark, or if the prompt loses a guardrail.
`agentSetupAvailability.test.ts` fails if shared owners lose the guide or the
pinned context gains it. The gateway's agent-activity suite proves two members'
agents stay distinct, only the caller's is marked `self`, and no account id
leaves the route.
