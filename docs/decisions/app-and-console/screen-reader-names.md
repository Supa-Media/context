# App and console: what a screen reader is told

## Names, states and roles are set without changing a drawn pixel (2026-12-24)

Dev2, 2026-12-24, asking for the app to meet the accessibility standard: "make
sure its as invisible as possible". The target is WCAG 2.1 AA (SUPA-344). A fix
nobody can see goes ahead; one that changes what is drawn, such as a colour, is
shown to the owner first.

- **The name goes on the element that has the focus.** The note's text box is
  CodeMirror's content element, so `files/editorName.ts` names it there, "Plan,
  note", and the phone's web view is sent the same name (`note-name`). A label
  on the box round the editor names nothing.
- **Every `<Modal>` has an `aria-label`.** react-native-web draws it as a dialog,
  and a dialog with no name is announced as only that.
- **A state is written twice: `accessibilityState` and `aria-*`.** The phone
  reads the first, and react-native-web 0.21 drops it in silence.
- **An existing row that holds buttons is a `link`, never a `button`.** Nothing
  inside a button is announced, so the folder row's own menu did not exist for
  a screen reader. A new row still puts its other control beside the button
  (UI guide, section 3).
- **Enter opens a link, from one listener** (`design/linkKeys.ts`).
  react-native-web leaves Enter on a `link` to the browser, which opens only one
  with an address, so a row changed from button to link would stop opening from
  the keyboard. Space presses buttons, not links.
- **The dimmed area behind a sheet is not a Tab stop of its own**
  (`tabIndex={-1}`), though react-native-web can still put the focus there as a
  dialog opens. Escape closes the sheet, through `onRequestClose`.
- **A sheet cell's name says its value** (`sheet/spokenCell.ts`), because a
  button's name replaces everything drawn inside it.

One exception is kept: a tab in the strip along the top holds its Close button,
which the standard's tab pattern has no place for. Close is also on the tab's
menu and on the keyboard.

**What a simplification would cost:** dropping the second form of a state, or a
label that looks redundant, changes nothing on screen, so nobody who can see it
will notice that a screen reader went quiet.

**The test that fails:** `apps/mobile/__tests__/accessibleNames.test.ts`. It
reads every `<Modal>` and every `accessibilityState` in the app, and mounts the
editor on both hosts.
