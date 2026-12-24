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
Still unproven on a Mac: a Japanese or Chinese input method (Option+E is not one: its Enter arrives plain), the file
chooser, a drop from Finder, dictation, whether a service worker registers, and live typing on the real gateway.
