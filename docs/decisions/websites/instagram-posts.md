# A site can draw an Instagram post or reel

_Dev2, 2027-01-01, sent the Briefings page of a church's site with Instagram's
embed code printed on it as words. Part of
[Bucket-backed websites](../websites.md), beside
[Spotify's player](./spotify-player.md)._

**The code goes on a line of its own in the page's note.** Either an `<iframe>`
of the post (`https://www.instagram.com/reel/<id>/embed`) or what Instagram's
own "Copy embed code" gives. In a layout, the `<iframe>`.

**Nothing of that code is passed through.** `instagramPost`
(`packages/shared/src/siteDesign/instagram.ts`) reads the kind and the id, and
the frame is written again from those, with the same sandbox as Spotify's:
without `allow-top-navigation`, a tap opens Instagram in a tab of its own.
Instagram's script never runs on a page. Without it the frame can't be told its
own height, so it keeps a reel's shape on a phone and is at most 400 pixels
wide; a photo that isn't tall has white below it.

**Some reels only play on Instagram, and that is Instagram's choice.** On
2027-01-01 two reels credited to licensed songs drew their picture with "Watch
on Instagram", and a tap opened them there; posts without a song, from the same
account, had a video in the frame. Nothing on our side changes it.

**The browser holds the same line.** The app's page and the finished page name
`www.instagram.com/p/`, `/reel/` and `/tv/`, and no other address there.
A shared note, a page on a site with no design and a chat draw a link, "Open on Instagram".

**A page that prints code says so.** A note's other HTML is shown as words, and
nothing said that: the check found "nothing to fix", Publish said "now live",
and an assistant told its person the reels were embedded. `rawHtmlShown`
(`packages/shared/src/notePage/rawHtml.ts`) finds it with the page's own parser,
and the check, the status and Publish each name it. It warns and never refuses,
because a page may mean to show code.

`apps/convex/__tests__/instagramPost.test.ts` fails if a lookalike address, an
author's attribute or a top navigation gets through, or if printed code goes
unnamed.
