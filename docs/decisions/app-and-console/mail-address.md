# App and console: Agent Mail's own address

## Agent Mail is at `/mail/<workspace>/<note path>` (Seyi, 2026-12-22)

Seyi, 2026-12-22 (SUPA-290): the address "should probably be something like context.lc/mail/<note-path> so essentially
replacing console with mail, that way refreshing keeps you in the mail view still using note paths as the navigation,
but just a different UI on top of it".

- **The path is the note a chat's mail is kept in**, written whole with its `.md`: position mail is in notes like
  `pos-1--pos-4.md`, which the console's shorter form can't write and read back. `?view=` is `team`, `asks`, `closed` or `tex`,
  `?thread=` the thread open in that note, `?page=` the page open over it, `?to=` someone there is no mail with yet, and
  `?q=` a search. With `view=asks` or `closed` and no thread, the path is the page that asked something, open beside the list.
- **What someone opens is a step Back returns from.** What the page does by itself (a chat's only thread opening, the
  first Team chat), and each letter of a search, changes the step they are on.
- **An address says nothing about a note.** The page asks the server which chat the note's mail is in
  (`{ask: "chat", at}`), as the reader. A note that isn't there, one held back and one with no mail are one answer, and
  the page then opens it beside Asks, where it says what the console says. A thread's id is made only from the note id
  the server gave back, so an address can't name another note's thread.
- **What is already here answers first.** The saved copy keeps which chat each of the last 50 notes opened shows in, and
  its asks name theirs, so a refresh opens from it and the server is asked only for a note neither names. It shows
  nothing the reader had not been given already, and the words still come from a read that checks who is asking.
- **Old links keep working.** `?mail=1` on the console moves to `/mail/<workspace>`, at the edge and in the app.
- **`mail` is a reserved name**, for a workspace and for the site at the top of the address.
- **The page is drawn by the workspace layout**, not by the route, which draws nothing. The router remakes a route's
  screen on every step, and Agent Mail would lose its drafts, its place in the list and its socket each time.
- **The router's record of steps is mended** (`features/app/browserSteps.ts`). After the browser's Back it wrote the
  page gone back to over the one ahead of it, so Forward found nothing and remade the whole console.
  `__tests__/browserSteps.test.ts` fails without it.

What undoing it costs: a refresh drops the reader back on Asks, no chat can be linked, and Back leaves the page.
`__tests__/agentMail/address.test.ts`, `addressPage.test.ts`, `consoleChrome/mailFillsWindow.test.ts` and the attack tests
in `apps/mcp/test/mailRowsReads.test.mjs` and `mailRowsReach.test.mjs` fail if it is.
