# The console in WebKit

_Part of [desktop](../desktop.md). Written by Claude for Dev, 2026-12-24 (SUPA-345)._

### The Mac app draws the console in WebKit

Dev, 2026-12-24: the Electron shell is replaced by a Tauri one. Electron brought its own Chromium; Tauri draws the
page in the system's WebKit. The console already ran in Safari, so there is still one page and no second build. Four
things broke or could break, and each is fixed for every engine rather than behind a check for the shell.

- **Enter while an input method is choosing.** WebKit ends the composition before that key, so it arrives with
  `isComposing` false and `keyCode` 229. New code asks `engine/composing.ts`; a bare
  `event.isComposing` sends half a Japanese or Chinese word. Held by `composing.test.ts` and
  `texChatComposerMic.test.ts`.
- **A file chooser nobody refers to.** WebKit drops the answer of an input that was collected while its chooser was
  open. `engine/chooseFiles.ts` holds the input until it answers. Held by `chooseFiles.test.ts`.
- **A drag that carries nothing.** WebKitGTK ends it as it starts. A tree row carries its path under a type of the
  app's own, never as text, so letting go over a note types nothing. Held by `folderViewDrag.test.ts` and, in a real
  engine, `e2e/webkit/treeDrag.spec.ts`.
- **Moving the window.** WebKit drops `-webkit-app-region` as it parses it. The Tauri shell moves the window by the
  page's top edge, all but the controls, so the page only says what to leave out: every `NO_DRAG_REGION` inside the bar
  needs `NOT_A_HANDLE` (`engine/dragHandle.ts`) beside it, or the empty space between tabs moves the window. Held by
  `appFrameRender/chrome.test.ts`. The styles go when the Electron shell does.

**What is proven where.** In the Rust app on a GitHub Mac, with a real pointer and keyboard (2026-12-24): a tree row
drops into a folder, the top bar moves the window and the tab row does not, typing, Cmd+Z, Cmd+A, C and V, Cmd+K,
pasting a picture and Tab reaching the buttons all work, and `localStorage` and IndexedDB survive a restart.
`localStorage` holds about 5.2 million Latin characters there, and half that once a value holds any other.
A picture picked nine seconds after the chooser opened still arrives. A file dropped on Agent Mail or on a note reaches
the page, and one dropped where nothing takes it leaves the page alone. With Apple's Japanese keyboard in the Tex chat
box, the Enter that picks a word arrives after composition ends, with `isComposing` false and `keyCode` 229, and sends
nothing; the next Enter sends. Two accounts typing in one note on a preview's gateway, the Rust app on Linux beside
Chrome, kept every word on both sides.

**What does not carry over.**
- **The service worker does not open the app offline.** It registers and holds the page, but WebKit does not ask it at a
  cold launch, so the shell must keep its own copy of the console. A shell that does was relaunched on that Mac with the
  server gone and opened.
- **Dictation is refused**, as it is in the Electron shell: the page may not use the microphone. The button says so and
  nothing crashes. Allowing it would need the shell to say yes and a speech recognition reason in its `Info.plist`.
- **macOS corrects spelling as you type** in plain boxes, as it does in Safari, where Electron did not. A field whose
  text must stay exact needs `autoCorrect={false}`; the note editor already has it off.

Still unproven on a Mac: a Chinese or Korean input method (the test Mac selected them but typed plain letters), and
macOS's own dictation key.
