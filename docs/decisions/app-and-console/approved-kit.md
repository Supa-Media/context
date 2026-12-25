# The approved kit: one way to show picked, a status, a menu and a dialog

Decided by Dev, 2026-12-24, on the redrawn component mocks ("think im
satisfied with the redrawn context components"). The rules are in the UI guide,
sections 1, 2, 3 and 6; this is why they are what they are, and what holds them.

- **The highlighter means picked, and nothing else.** It sits behind the name
  of the chosen tab, view, choice, menu row or sidebar place. Underlines, radio
  dots, filled chips, grey fills and side bars are gone, and so are the amber
  and red swipes behind a status, because a second meaning for the same mark
  made neither readable. Simplifying this back to "an underline is lighter"
  brings back five ways to say one thing.
- **A status is a small drawn icon in its tone, then plain words.** Still no
  pill, badge or dot. The icon carries the colour so the words stay readable in
  both schemes.
- **Every icon is the accent blue**, in light and dark, except on a filled
  button (the button's words' colour) and a red Delete.
- **The final delete is an outlined button with red words**, not a solid red
  one: the solid was louder than anything else in the app.
- **A menu is drawn like the app's lists**: its name, an icon and hairline per
  row, corner 14, a soft shadow and no border. It grows from the corner it
  opened from, and on a phone the page behind fades.
- **A dialog is the same card on a phone as on a computer**, in the middle of
  the page with two equal buttons. The sheet from the bottom is retired; the
  `sheet` prop only says "this is a phone".
- **Form fields are 48 tall**; 36 is for a dialog, and 28 and 36 for a toolbar
  row beside a button of that height. Focus is one accent line, with no second
  outline.
- **The default sizes stay the default** (Dev, 2026-12-24, later the same day).
  The kit first shipped with words at 15 and 13, rows at 64 and 52, menu rows at
  44 and bigger switches, boxes and buttons. Dev asked for the old sizes back:
  "if people want bigger text like that it should be in accessibility
  settings". So it is 13, 12 and 11 on a computer, rows are 52 tall in a
  list, 44 in a table and 32 in a menu, and the look above is unchanged. A larger interface is
  a setting somebody turns on, planned in @supa `projects/context-accessibility`.
- **Every page title is 28.** The phone's 34 role is removed from the scale.

- **There is one Back and one Close** (`BackButton`, `CloseButton`). Back is top
  left, a drawn chevron and the name of the place it goes to; Close is top
  right, a drawn ×. There were eight ways to go back before, from a typed "‹" to
  a filled round key. On a phone the bar over every page in Browse is the
  page's own paper, so the words have something to stand on; only over a page's
  cover and the map is Back a round key alone.
- **There is one list row and one table** (`ListRow`, `Table`). Fourteen
  lists drew their own: Shared with me, bots, the vault, meetings, projects, the
  members of a workspace and every list on the Tex page among them, each with its
  own height, line and arrow. A row says one fact and offers one thing on the
  right, and Report moved behind the row's ••• so it is not the loudest word on
  every row. A row's own button (Restore, in the Trash) is `button`, drawn beside
  the row's press and never inside it: a button in a button is one control to a
  keyboard and a screen reader. A table is only for a list somebody sorts, and is rows on a phone.
- **Nothing is typed that could be drawn.** Every arrow, tick, cross and sort
  mark is an icon of the set (a sheet's kinds of column too, in its header and
  in a table inside a note), and the only waiting mark is the # writing itself:
  `Busy` where it stands beside words, `Loading` where it stands for a page.
- **A sheet's menus are the shared menu's**: under the thing pressed on a phone
  as on a computer, the same rows, with the field, the switch and the choices
  of the kit on top where the menu also sets something.

Held by `buttonPick`, `backAndClose`, `listAndTable`, `switchInk`, `cardMock`, `typeScale`, `menuRender*`,
`sharedDialogButtons`, `folderViewSwitchUnderline`, `areaStatus` and
`icons`, `typedMarks` and `kitLoadingMoved` under `apps/mobile/__tests__`, and by the component sheet at
`/preview/kit`.
