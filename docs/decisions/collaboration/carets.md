# Carets in a shared note

## Carets: everybody else's, and your own other device while you type there (2026-12-31)

**Decision.** Everybody else's caret is drawn wherever a note is open: the web, the desktop app and the phone's editor.
Your own other device's caret is drawn too, labelled "You", from when it moves until it has been still for ten seconds
(Dev2, 2026-12-31: "it's fine to hide your own cursors, but we should show an active cursor"). One left parked where you
last typed is still never drawn (Dev2, 2026-10-27).

The phone's editor is a web page inside the app, so carets cross its bridge as places in the shared document, not as
offsets: the room's roster goes in (`carets`), this person's selection comes out (`selection`), and the page draws them
with the web editor's own extension (`files/webview/carets.ts`).

Every time a member says where they are counts as moving, even from the same place (2026-12-31). A place names the letter
after the caret and typing goes in before it, so judged by the place alone somebody typing on and on never moved: their
name faded after three seconds, and your own other device was not drawn. So a caret that others' text only carried along
is not sent at all.

**What a simplification would cost.** Drawing your own caret without the time limit brings the parked one back:
`apps/mobile/__tests__/presence/ownOtherDevice.test.ts`. Dropping either message leaves the phone seeing nobody, or
nobody seeing the phone: `apps/mobile/__tests__/webviewBridge/carets.test.ts`. A note kept on somebody's computer uses
the same room, held to three accounts at once in `apps/mcp/test/localTyping.test.mjs`.
