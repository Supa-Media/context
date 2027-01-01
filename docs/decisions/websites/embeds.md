# A site can draw any service's embed

_Dev2, 2027-01-01: "why can't we just support all embeds?", "if we can support
all iframe that would be great". Replaces "another service is its own decision
and its own exact address" in [Spotify's player](./spotify-player.md). Part of
[Bucket-backed websites](../websites.md)._

**Paste the code the service gives.** Any public https `<iframe>`, alone on its
lines in a page's note or anywhere in a layout: YouTube, Vimeo, Maps, Calendly,
a form. It may sit in the box a service wraps it in, and run over several lines.
TikTok's and X's code is a quote and a script; the post is read from the quote
and the script never runs.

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

**It says whose it is.** An embed can hold a form, and a visitor sees context.lc
in the address bar, so a line under it reads "From example.com" and opens it in
a tab. Videos, maps and posts from a few large services say so themselves and
have no line. The line also serves where a service refuses to be framed, which
nothing on our side can change. Opened as a page, and not in a frame, the address shows nothing.

**Not embedded:** our own hosts, a name that is not public, an IP address, a
port, `http` (read as https). Any other script stays out, since it would run in
the page itself. A note shared on its own, a site with no design and a chat draw
a link.

**Known limits.** The desktop app refuses to open outside hosts in a frame, so
there an embed is empty above its line. A self-hosted deployment's sites use
our frame, which learns the embed's address and keeps nothing.

`apps/convex/__tests__/siteEmbed.test.ts` and
`infra/router/src/embedFrame.test.ts` fail if an author's attribute, one of our
own hosts or a top navigation gets through, or if the address answers outside a
frame.
