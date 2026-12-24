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

- **Colour:** `muted` at rest for chrome (toolbar, chevrons, ×), `text` on hover or when it is the thing itself; `accent` only when the icon means "on" or "yours"; a tone colour only inside that tone's pill or banner.
- **An icon-only button always has a name** (`accessibilityLabel`) and shows it on hover (`useHoverTitle`). If people need the name to understand the button, use words instead.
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
Coloured underline,"A status that is on track (Sayo, Dec 8): green, on plain words","Replaces every status pill and dot"
Amber highlighter,"A status that is waiting (Dev, 2026-12-22, replacing the amber underline), a soft swipe behind the words","`warnSwipe`"
Red highlighter,"A status that is blocked or failed (Sayo, Dec 8), a swipe behind the words","Replaces the red pill; kept for blocked and failed only, so it stays rare"
Dashed loop,None yet,Not used: keep it until a job needs it
```

- **Status is plain words with a mark (Sayo, Dec 8, a hard rule for everything):** no pill, capsule, badge, tinted tag or coloured dot, anywhere. On track: a green pencil underline. Waiting: a soft amber highlighter swipe, and the words say on whom ("Waiting on Lin"). Blocked or failed: a red highlighter swipe behind the words. Done: plain grey words, no mark. **One exception (Seyi, 2026-12-23):** in Agent Mail a bot with a problem has one plain 8 px dot on its face, amber (`statusWarn`) while paused, red (`crit`) once stopped or offline, and a healthy bot has none; the word is said in the chat header and on hover ([bot-signs](../../decisions/app-and-console/bot-signs.md)).
- Status marks are the only marks drawn in a tone colour. Every other mark is drawn in `text` (pencil) or its own wash (tape, highlighter).
- **A mark draws itself when it appears** (Sayo asked, Dec 8): a highlight or underline swipes on left to right in 200 ms on the motion curve when you make it or when a status changes; a mark that was already there is simply there. Reduced motion shows it at once.
- Never put a mark on a button or a heading. Never make a new mark: a new job reuses one above, or is a look call for Sayo.

## See it

