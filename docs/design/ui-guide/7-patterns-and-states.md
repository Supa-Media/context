# 7. Patterns and states

By Urkel, Dec 9, 2026. Approved Dec 9, 2026. The text of the [Context UI/UX guide](./README.md); its live mocks and review comments stay in `resources/design/ui-guide/` in Context, which leads this copy.

**Rule: the same job is done the same way everywhere. Reversible things happen at once with Undo; irreversible things ask once, naming the action. Every screen has a designed empty, loading, error and offline state, and never claims "nothing here" before it knows.** **Open call 1 for Sayo** (the status line), redrawn without pills below. **Call 7 picked** (Sayo, Dec 8; redrawn by Dev, Dec 24): empty pages show one drawing, the feature's own icon or the # where there is none, over a short title.

## Actions

- **Outside a dialog:** the primary first and left-aligned, in Tex blue; the way out right beside it as a TextLink (Skip, Not now), or a quiet Button when it is a real second choice. Never push two actions to opposite edges.
- **In a dialog:** Cancel, then the action, at the trailing edge (on a phone, side by side across the card; see call 9 in section 5). The action button says the verb ("Delete", "Invite 3 people"), never "OK" or "Yes".
- **Undo beats confirm.** Moving, renaming, archiving and closing happen at once and show the quiet Undo line for 8 seconds (section 3). Only what cannot be taken back (delete for good, send, publish, revoke) asks first, with the danger button.
- **Removing something you just typed** is a bin; removing something that already exists is Remove, then confirm.
- **A result shows where you acted.** A saved field shows Saved beside it; a success never gets a dialog.
- **Anything a person can do, an agent can do too** (the agent door), so no action lives only behind a gesture.

## Forms

- The field is a box (section 3). Label above it, help under it; on an error its edge turns red and the words under it say what is wrong and how to fix it ("A handle can't have spaces. Try harbor-club."). Check on leaving the field or on submit, never on every keystroke.
- Ask only for what is needed now. Optional fields say "optional"; required ones say nothing.
- Notes and most fields save themselves. Settings text fields have a Save button under them, right-aligned.

## Choosing, keyboard and focus

- What is picked is what the keyboard acts on. Esc closes the top-most thing; Enter does the primary action; ⌘K opens search and commands everywhere.
- The focus ring (2px Tex blue, outside the edge) shows for the keyboard only. Tab order follows reading order.
- Several rows selected are one operation, with one Undo.

## Status

- **No status pills, a hard rule for everything (Sayo, Dec 8).** Never a capsule, badge, tinted tag or coloured dot. A status is a small drawn icon, then plain words: green check done, blue ring on track, amber clock waiting, red ring blocked or failed (section 2; Dev, 2026-12-24). The one dot allowed is on the face of a bot with a problem in Agent Mail (section 2).
- **Say what is needed:** "Waiting on Jon", not "Waiting"; "Blocked: no quote", not "Blocked". Case is consistent (A-P5).
- **Health is shown only when it needs attention.** Finished work shows no health. Grey ages, never amber, for something merely old.
- **Due dates on lifecycle steps (Steve, Dec 9).** A step line shows its due time from the `due` column in lifecycle.csv, in plain words after the step: "Order the slip rails · due 6:00 PM ET Dec 9". An open step past its due time says "overdue" instead, with the amber clock; no chip, badge or new colour. A done, skipped or parked step shows no due date at all. Times follow the copy rule: 12-hour, with the zone.
- **Parked steps (Steve, Dec 9, t_hjjd).** A lifecycle step whose state is `parked` is on hold on purpose: it reads "Write the brief: parked, <why>" with the amber clock, as waiting words have, and "Parked" in plain meta on its line, as "Skipped" does. The reason is shown as the sheet writes it, as a blocked step's is. It asks nobody (no Approve, Skip or Blocked) and holds the steps after it.
- How a project shows where it stands is call 1, below (picked: the step track) (first drawn in status-line-options, all four with pills; redrawn here without).

## Call 1: the status line (picked: 3, the step track)

**Sayo picked 3, the step track (11:46 PM ET Dec 8):** the project's steps in a row, done ones crossed out in pencil, the current one carrying the status icon. The other three stay in the mock for comparison. Switch the option and the status. The step lines underneath carry Steve's due-date rule: switch the clock to "After due" and the open step past its time says "overdue" in amber; done and skipped steps never show a date.

**Recommendation 1, the quiet sentence:** the mark says how it is going and the words say what happens next, in the same line people already read. 2 adds who said it and when, useful once updates are written by people. 3 is for projects with fixed steps. 4 says least.

## States every screen designs

```csv
State,Rule
Loading,"Keep the last content, or stay quiet. Never show zero, empty or 'not connected' before the answer arrives (an absence is a claim). After about 1 second the # writes itself: alone in a waiting pane, beside what is happening on a line (Dev, Dec 24). One # to a page: parts that load on their own share it (`LoadingGroup`), the widest pane still waiting or the first section, and the rest stay quiet (Dev, Dec 24: ""this looks crazy""); after 10, show progress. Tex's chat is the exception to that last rule: one line, 'Tex is working on it', then 'Still working. This may take a while.' after a minute, never its steps or the time (Dev, Dec 24)."
Empty,"Say why it is empty and give the one next action (call 7). An empty filter says so and offers to clear it."
Error,"Next to the thing that failed, in plain words, with a fix or Try again. Never a code alone. Never blame the person."
Offline,"The status bar says so; edits queue and say they will sync; nothing pretends to have saved."
No access,"Say who can give access and how to ask."
Disabled,"Say why, beside it or on hover. Prefer hiding what can never apply."
Long words,"One line with an ellipsis for names, two lines at most for titles; the full text on hover and in the panel."
Many items,"Lists past about 50 rows group or page; nothing renders thousands at once."
```

## See it, with call 7 as picked

Switch the state. Empty is one drawing at 40 in the accent blue (`EmptyState`'s `icon`, or the #), a short title in Libron, one muted line when it helps, and one button only when there is a next step. A page a link opens with nothing left to do (saved, expired, connected) is the same drawing in the middle of its own page (`FlowEnd`), and one that asks for something is a settings page with a way through it (`FlowPage`).

**Call 7, picked (Sayo, Dec 8):** the # mark and as few words as possible. Errors, offline and no access still say what happened and how to fix it, because there the words are the help.
