# A site can draw any service's embed

_Dev2, 2027-01-01: "why can't we just support all embeds?", "if we can support
all iframe that would be great". Replaces "another service is its own decision
and its own exact address" in [Spotify's player](./spotify-player.md). Part of
[Bucket-backed websites](../websites.md)._

**Paste the code the service gives.** Any public https `<iframe>`, alone on its
lines in a page's note or anywhere in a layout: YouTube, Vimeo, Maps, Calendly,
a form. It may sit in the box a service wraps it in, and run over several lines.
Code that is a quote or an empty box and a script (TikTok, X, Calendly) is read
for the address it names in a note, and the script never runs; a layout takes the `<iframe>`.

**The page frames us, and we frame the service.** A site is drawn on context.lc,
where people are signed in, so its policy names the outside hosts it may frame.
Opening it to every https address would let one slip in the app frame anything.
Instead an embed is `page.ctxlc.site/_page/embed?src=…`
(`infra/router/src/embedFrame.ts`), a page of ours with no script on a domain
with no session, and that frames the service. No policy of the app changed.
`page` is a name nobody can claim.

**Held by the sandbox.** Both frames leave out `allow-top-navigation`,
downloads and dialogs, and grant no camera, microphone or location. Nothing of
the pasted code but its address and its size is kept.

**An address we don't know waits to be pressed.** An embed can hold a form, and
a visitor sees context.lc in the address bar. A line naming the address was not
enough: a review cropped it off with the page's own CSS and was left with a
sign-in form on context.lc. So an unknown address is a button, "Show this from
example.com", and is framed when the visitor presses it, over a line that names
it. Services that only ever draw their own player, map, form or calendar
(`KNOWN` in `embed.ts`) are drawn at once. Add one only if nobody can make it
look like a page of ours.

What is left: a page made to deceive can lay a picture over the button and have
it pressed. No rule of ours reaches what an author's CSS puts on top. A site's
own forms leave the same gap ([site-forms](./site-forms.md)): an author draws
them as they like and gets the answers. Closing it means asking in the app's own
screen, or sites leaving context.lc.

A service may refuse to be framed, which nothing on our side can change. Opened
as a page, and not in a frame, the address shows nothing.

**Not embedded:** our own hosts, a name that is not public, an IP address, a
port, `http` (read as https). Any other script stays out, since it would run in
the page itself. A note shared on its own, a site with no design and a chat draw
a link.

**Known limits.** The Mac app draws the services that are drawn at once and leaves
any other embed empty
([why](../desktop/rust-shell.md#a-navigation-is-checked-when-it-starts-and-again-when-it-commits)). A layout published before this keeps its look without
the embed until the next Publish. A self-hosted deployment's sites use
our frame, which learns the embed's address and keeps nothing.

`apps/convex/__tests__/siteEmbed.test.ts` and
`infra/router/src/embedFrame.test.ts` fail if an author's attribute, one of our
own hosts or a top navigation gets through, or if the address answers outside a
frame.
