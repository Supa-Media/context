# 11. Behaviour: how things respond

By Urkel, Dec 9, 2026. Part of the [Context UI/UX guide](./README.md). Added Dec 8 from a review comment; **Sayo confirmed all six rules, 11:46 PM ET Dec 8** (call 11).

**Rule: the app answers every touch at once, never loses what you typed or where you were, and never moves under your finger.** Sayo said the invisible behaviour is what interests him most; section 7 covers Undo, focus rings and errors, and this section covers the rest.

## The rules

```csv
Rule,What it means,How a PR shows it
"Every press answers within 100 ms","The pressed state shows at once, even when the work takes longer; then the work says what it is doing after about 1 second (section 7)","A screen recording, or the press handler sets state before any await"
"Simple edits show at once","Renaming, ticking, moving and typing change the screen first and save behind; if the save fails, what you typed stays and the app says so beside it, with Try again","A test that fails the save and checks the text is still there"
"Focus comes back","Closing a menu or dialog puts focus and the cursor back where they were; arrow keys move through menus; Esc closes the top-most thing","A keyboard test: open, Esc, type"
"Nothing is lost","Typed text, scroll position and cursor position survive switching notes, views, tabs and a reload","A test that switches away and back"
"Nothing jumps","Space is kept for what is still loading; a row that arrives makes room smoothly (section 6); nothing shifts under a finger about to press","Shots at load and loaded; a layout-shift check"
"The keyboard never covers the line","On a phone the line being typed and its toolbar stay above the keyboard","A 390 shot with the keyboard open"
```

## See it

Type in the field and press Save while "Make the save fail" is on: the words stay and the line says why. Open the menu with the button, close it with Esc, and the focus is back on the button.

