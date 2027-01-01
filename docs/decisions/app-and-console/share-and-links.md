# App and console — sharing into Context, and links that open the app

Decided by the owner, 2027-01-01 (SUPA-558). Nothing here works on a released app yet: the share sheet entry and the
link entitlement come with the next iPhone build.

### What is shared becomes one note in your own Inbox

Context in the iPhone share sheet takes text, a web page, pictures and plain text or Markdown files. One share is one
new note in the **personal workspace's** Inbox. Never in the workspace that happens to be open: a photo from the camera
roll must not land in front of a team. `ShareHost` opens the personal workspace first, and checks again after each slow
step that it is still the one open and still yours. It waits for `/console` to go to the last place by itself, and
closes the open note before it starts: an upload belongs to the note it began in, so a picture sent while another note
was open, encrypted or opening was refused, and the share extension's copy is gone by then.

- The note is made and written the way a typed one is, so it has the same history, offline queue and permissions.
- It is written only into a new empty note. Words already there win, and the person is told to share again.
- A page's title is somebody else's words: it is escaped into one heading.
- A file Context can't keep is said as not saved.
- The iPhone holds one share at a time. A second one shared before the app could take the first (signed out, or still
  loading) replaces it.
- SVG is refused, as it is for any picture.
- The share extension leaves a copy of each file in the app's shared folder. The app deletes it once read, saved or not.

The extension is the `expo-share-intent` native module. The app reads it with `requireOptionalNativeModule`, never the
package's JavaScript, so an app built without it runs the same code and does nothing.

### A link opens a page and never presses a button

`/.well-known/apple-app-site-association` is answered by the router, for `/console`, `/meetings` and `/alert` only.
Sign-in, connecting, sharing links, invitations and the public pages stay in the browser, where their sessions are.

The app's own shortcuts use addresses that act (`quickAction`, `activityAction`, `controlToken`). Anybody can write a
web link, so an `https` address never carries those: Apple's file leaves such an address in the browser, and
`+native-intent.ts` removes the keys again before the app sees it. `shareLinks.test.ts` and `appLinks.test.ts` hold
both halves.

The file names the app by its Apple team, which is not written in this repository. The deploy passes `APPLE_APP_ID` from
`APPLE_TEAM_ID`; without it the file is a 404 and links stay in the browser. **The file must be live on context.lc
before a build that claims the domain is installed**: an iPhone reads it at install, and a missing file is remembered.
