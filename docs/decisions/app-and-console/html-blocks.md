# App and console — HTML blocks with scripts off

## An author's HTML is drawn on the separate address with its scripts off (2026-12-24)

SUPA-286, decision 3: raw HTML and CSS are allowed in notes (Seyi, 2026-12-22),
shown only in a sandboxed frame on a separate origin with no cookies and
scripts off. [Live mocks](./live-mocks.md) are the accepted exception (Steve
Jobs, 2026-12-23): `html-preview` blocks and `![[name.html]]` files keep
running in the frame they had, and nothing here changes them.

### The fence

```` ```html-block ```` (optionally `height=<px>`, 80 to 1200, 320 when absent;
a taller page scrolls inside), at most 50 KB, refused at save above that in
words that never suggest a `.html` file, since an embedded file does run. A
plain ```` ```html ```` fence stays quoted code, as [live
mocks](./live-mocks.md) decided: drawing it would turn every snippet anybody
has quoted into a frame. Typing ```` ``` ```` offers it beside the others.

### Two frames

A frame with scripts off cannot be handed anything by message, and the app
cannot post a form to another origin (its enforced policy is
`form-action 'self'`, which stays). So:

1. The app frames `/v1/still` on `context-embed`, a fixed page of ours, and
   posts it the HTML once it says it is ready. That frame is
   `sandbox="allow-scripts"`, for the page's one script.
2. The page draws the HTML as the `srcdoc` of a second frame whose `sandbox`
   is **empty**. This is the only frame an author's HTML is ever in.

Two things each stop a script on their own: the empty `sandbox`, and the
page's policy, which a `srcdoc` document inherits. Its `script-src` is the hash
of our one script, with no `'unsafe-inline'`, so no inline script or `on*`
handler matches. The same policy has `default-src`, `connect-src`,
`form-action`, `base-uri` and `frame-src` at `'none'`, and `img-src data:`.
`frame-src 'none'` is also what a live mock does not have to rely on: a link in
the block cannot take its own frame to another address.

The Worker still sees no note. The HTML goes from the app to the frame inside
the browser.

### Where there is no separate address

The fence stays code. It never falls back to a frame on the app's own address.
That is the phone app's editor today (a web view, with no origin for
`frame-ancestors` to name) and any build that names no sandbox. The web app on
a phone draws it.

A pull request's preview has no sandbox Worker of its own, so its emulators
Worker answers `/v1/still` (`packages/sandbox/src/previewStill.mjs`), and the
preview's build names it in `EXPO_PUBLIC_HTML_BLOCK_ORIGIN`. The router serves
the app from another host, so the two are separate there too. The router was
tried first and dropped: its `workers.dev` host is also where a preview's app
works signed in. Live mocks on a preview are still previews, as before.

### What a simplification would cost

- One frame instead of two: the author's HTML would share a document with a
  script, or the frame would need the app's policy loosened to be posted to.
- `srcdoc` straight from the app: no separate address, and the app's policy
  instead of this one.
- Drawing it through the live mock's frame: its scripts run.
- `'unsafe-inline'` in `script-src`: the empty `sandbox` is then the only guard.

**The tests that fail:** `infra/embed-sandbox/test/still.test.mjs` (the policy,
the empty `sandbox`, who may hand it HTML),
`apps/mobile/__tests__/livePreview/htmlBlock.test.ts` (the address, the
hand-over, no fallback, `html-preview` unchanged),
`packages/sandbox/src/previewStill.test.mjs` (previews only) and, in a real browser,
`apps/mobile/e2e/webkit/htmlBlockFrame.spec.ts` (scripts, handlers, links,
forms, fetches, the session, a full-screen cover, with a control that runs).

### Known limits

Pictures are `data:` only: a picture kept in the workspace does not show in a
block yet. Links in a block do nothing;
pressing one in Chromium can open an empty connection to its host (measured
2026-12-24: no request and no bytes). The frame's ground is white in dark
mode, as a drawing made for a light page needs.

In Chromium a block, like an `html-preview` block, can connect to another site
when the note opens, with nothing pressed: no web request follows and nothing
from the session gets out, but that site can tell the note was opened, when, and
from which network address.
