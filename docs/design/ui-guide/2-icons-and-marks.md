# 2. Icons and pencil marks

By Urkel, Dec 9, 2026. Approved Dec 9, 2026. The text of the [Context UI/UX guide](./README.md); its live mocks and review comments stay in `resources/design/ui-guide/` in Context, which leads this copy.

**Rule: icons come only from the app's own set (`features/design/components/Icon.tsx`, 95 icons). Hand-drawn marks come only from `SketchMark`, and each mark has one job.** No icon library, no icon font, no emoji standing in for an icon.

## Icons

- **One box, one stroke.** Every icon fills exactly its size × size box, and the stroke is worked out from the size (`strokeFor`: 9% of the box, to the half point). Never pass your own stroke.
- **Four sizes** (proposed; the code uses ten today):

```csv
Size,Where
12,"Inside a pill or next to meta text"
16,"Menus, inline with interface text, small (28) buttons"
20,"Rows, the toolbar, icon buttons (36)"
24,"The phone's bottom bar and phone headers (44 targets)"
```

- **Colour:** every icon is the accent blue, in light and dark (Dev, 2026-12-24: "they can follow the same color that we have for icons currently"). Two exceptions: on a filled button it takes the button's words' colour, and on a red Delete it is red. A status icon keeps its tone.
- **An icon-only button always has a name** (`accessibilityLabel`) and shows it on hover, drawn beside it after 0.3 seconds, and at once for the next icon (`HoverLabel`; the browser's own tooltip was too slow to be seen, Dev, 2026-12-25). `hoverNames.ts` does this for every button in the app; pass `tip` when the name also carries a subject ("Mark done: Fix the export" says "Mark done"). A plain × and the arrow that opens a row in place say nothing (Dev, 2026-12-25: "im guessing not all icons need it"). If people need the name to understand the button, use words instead.
- **Add an icon only in the same change as the control that needs it**, drawn in the set's own primitives (rectangles first, a path only for a curve). The set holds what is drawn today and nothing speculative.
- **Emoji are content, not interface.** A page's own emoji (a note or folder's head emoji) is fine; an emoji as a button, status or bullet is not.
- **Settings rows have their own icons** (`features/console/settings/rows/SettingsIcon.tsx`; Dev, 2026-12-22: "we should have custom drawn icons"): brush-drawn in Context blue at 20, one per row, and only at the head of a settings row. A connected app shows its company's own mark there (`appLogos.ts`) and a person their picture. Toolbars and menus keep the set above.
- Finding: icons are drawn at 10, 11, 12, 13, 14, 15, 16, 17, 18 and 20 today (about 260 uses). They map onto the four sizes in one codemod, after approval.

## Pencil marks (SketchMark)

The hand-drawn marks are what make Context look like paper rather than a template. They are seeded by their words, so one chip keeps one drawing on every device.

```csv
Mark,Job,Where today
Highlighter behind the pick,"The pick: the chosen choice in a row of words (Dev, 2026-12-22, replacing the pencil loop)","SwipeChoice: ⌘K workspace chips, the note toolbar; `pickWash`, yellow on light and blue on dark"
Pencil loop,None now,"Not used: the pick is a highlighter since 2026-12-22"
Masking tape,A tag,"Tags on board cards, the side panel, the tags sheet, the phone folder head"
Pencil underline,"A word the app recognised in what you typed",Quick-add (an owner)
Highlighter,Highlighted words inside a note,"The editor's ==mark=="
Coloured underline,None now,"Not used: a status is an icon and words since 2026-12-24"
Amber highlighter,None now,"Not used: a status is an icon and words since 2026-12-24"
Red highlighter,None now,"Not used: a status is an icon and words since 2026-12-24"
Dashed loop,None yet,Not used: keep it until a job needs it
```

- **Status is a small drawn icon, then plain words (Dev, 2026-12-24, replacing the underlines and the amber and red swipes):** no pill, capsule, badge, tinted tag or coloured dot, anywhere. The icon carries the tone and the words stay in text colour: a green check for done well, a blue touch mark for on track, an amber clock for waiting (the words say on whom: "Waiting on Lin"), a red mark for blocked or failed. **One exception (Seyi, 2026-12-23):** in Agent Mail a bot with a problem has one plain 8 px dot on its face, amber (`statusWarn`) while paused, red (`crit`) once stopped or offline, and a healthy bot has none; the word is said in the chat header and on hover ([bot-signs](../../decisions/app-and-console/bot-signs.md)). **A second exception (Seyi, 2026-12-25):** on the Organization app's chart an area is a strip of tape with a small drawn ring that says how its number stands, a tick on target, a part-drawn ring for how far it has come, dashed with no reading; its other look, Color, picked in the key, tints the tape green or amber instead; the key under the chart and the screen reader say it in words ([organization-app](../../decisions/app-and-console/organization-app.md)).
- **The highlighter means one thing: picked.** It sits behind the name of the chosen thing and nowhere else, so nothing else on a page may look like it. Marks are drawn in `text` (pencil) or their own wash (tape, highlighter).
- **A mark draws itself when it appears** (Sayo asked, Dec 8): a highlight swipes on left to right on the motion curve when you make it, in its own slow time (section 6); a mark that was already there is simply there. Reduced motion shows it at once.
- Never put a mark on a button or a heading. Never make a new mark: a new job reuses one above, or is a look call for Sayo.

## See it

