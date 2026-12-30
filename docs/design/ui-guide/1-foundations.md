# 1. Foundations: colour, type, spacing, corners, elevation

By Urkel, Dec 9, 2026. Approved Dec 9, 2026. The text of the [Context UI/UX guide](./README.md); its live mocks and review comments stay in `resources/design/ui-guide/` in Context, which leads this copy.

**Rule: every colour, size, gap, corner and shadow on screen is a token from `apps/mobile/features/design/tokens`. A number typed into a screen is a defect**, counted by `scripts/check-hand-set-styles.mjs`. **Call 5, picked by Sayo (Dec 8): section labels in sentence case.**

## Colour

Paper and ink, in two designed palettes: Paper in light and Graphite in dark, not one inverted. Hue is rationed: each hue has one job, and nothing else may use it.

```csv
Hue,Token,Light,Dark,Means,Never
Tex blue,accent / accentText / hint*,#2A45CF,"#3550E0 (marks, links); main button cream #EDE8E0","Yours, here, do this: the main button, focus, the selected thing, the logo. Links use the brighter link blue #3B5BDB (dark #7087EA), with no underline until hover or focus (Sayo, Dec 8)","Decoration. A status, except the on-track ring (Dev, 2026-12-24). The pale #8A9BF2 as a fill (Sayo, Dec 8)"
Sage,ok / okText,#3E7A4E,#82C98E,"Done well: the drawn check before the words (section 2)",Brand or emphasis; a pill or dot
Amber,warn / warnText,#96600A,#DFAC52,"Waiting: the clock before a status (Dev, 2026-12-24)",An error; a pill or dot
Rust,crit / critText,#B23A2B,#F08C7C,"Blocked or failed: the icon before a status (Dev, 2026-12-24); an error box edge and its words; the final delete button",Emphasis; a pill or dot
Iris,shared* / markTeam,#6A46B8,#B9A3F2,"Someone else's workspace, or a team note",Anything else
Neutrals,"ground, surface, surface2, surface3, line, lineStrong, text, text2, muted","#FFFDF9 … #1A1714","#100F0E … #EDE8E0","Everything else, including private (the default wears no hue)",
```

- Text is `text`, secondary words `text2`, metadata `muted`. Dividers are `line`; a control's edge is `lineStrong`.
- A selected row is `rowSelected`; a hover is `chipFill`. A tone appears on a status only as its icon (section 2), never as a pill, badge, tag or dot (Sayo, Dec 8); a wash plus its border fills a banner; a solid tone fill is only the final delete button.
- Side palettes (`landingColors`, `phoneColors`, `texDashboardColors`) are folded into these roles. The published website and the landing page keep their own voice; nothing in the app borrows it.

## Type

```csv
Role,Desktop,Phone,Face,Use
label,12,12,"Instrument Sans 600","Field labels; section labels, in sentence case (call 5, Sayo)"
meta,12,12,Instrument Sans,"Counts, times, paths, a row's second line"
ui,13,16,Instrument Sans,"The default: rows, tabs, buttons, menus, fields"
lede,15,17,Instrument Sans,"Dialog bodies, settings prose, empty states, large buttons"
body,16,17,Libron,"Note text (column 640)"
h3,19,20,"Libron for note headings; Instrument Sans 600 for dialog and panel titles",
h2,23,22,Libron,Page and note section headings
title,30,28,Libron 600,A note's or a page's title
display,40,46,Instrument Sans,Landing and first run only
```

- **Libron is for reading and for titles** (note text since Oct 11; titles with style A on Dec 8). Everything you operate (rows, buttons, menus, dialog and panel heads) stays Instrument Sans. Mono is only for a value you copy: an address, a path, a key.
- Weights: 400 and 600. 500 only for a link. No italics in the interface.
- Line height 1.5 for the interface, 24 for body text. Sentence case for everything, including buttons and titles.
- Findings (code differs): `fonts.display` is still Instrument Sans, so titles are not yet Libron; four side scales sit off the scale (`texChatType` 14 and 14.5, `areasType` 14, `settingsHomeType` 21, `texPageType` 9). `settingsRowType` (14, a row's value on a phone) has its reason: the settings board Dev approved on 2026-12-22. Each folds onto a role or gets a recorded reason.

## Spacing (Option A)

4, 8, 12, 16, 24, 32, and nothing else. The bigger the separation, the bigger the gap: inside a chip 8, inside a row (12), between paragraphs 16, between groups 24, section to title and page gutters 32 (16 on a phone). Finding: `tokens/spacing.ts` still offers 20 and 28 (`x5`, `x7`); they come out.

## Corners

One nesting family on every device: **6** for a row, chip or check box; **10** for every button, a field or a panel; **14** for a card, a menu or a dialog (Dev, 2026-12-24); and the round end of the switch track. Buttons and fields are regular, with 10 corners (Sayo, 11:33 PM ET Dec 8, replacing the stamp: "a professional touch"). Nothing is a pill: no status pills and no capsule chips. One exception, on the phone only: the bottom bar of Notes, Mail and You and the New button beside it are round (Sayo, 3:29 PM ET Dec 24; section 5). On a computer, the big + in the corner is round (Seyi, 2026-12-30; section 4). A child's corner is its parent's minus the padding between them.

## Elevation

Lines first. A card is a hairline (`line`) on `surface2`, never a shadow. Only what floats over the page casts one, and there are five, lit from where the thing comes from: `floating` (toolbar, popover), `bubble` (the small bar over selected words or a cell, with a thin edge drawn in the shadow), `drawer` (from the side), `rising` (a sheet from the bottom), `window` (a dialog). Dark mode uses its own deeper set. A dialog sits over the `scrim`.

## See it

The tokens are drawn live, light and dark, desktop and phone, in the mock in the Context project.

**Call 5, picked: sentence case** (Sayo, Dec 8). Finding: Projects still draws small capitals and `pointerType.label` still says uppercase; both change after the freeze.
